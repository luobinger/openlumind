# OpenLumind bridge for SketchUp: lets the OpenLumind agent run Ruby inside this SketchUp.
#
# Installed as Plugins/openlumind_bridge.rb by app-scripting/scripts/sketchup-install.(sh|ps1), so SketchUp loads it when it
# starts (if the extension loading policy lets an unsigned file load); `load "<that file>"` in the Ruby Console starts it
# in a SketchUp that is already open. Loading it again restarts it with the new code; OpenLumindBridge.stop turns it off.
#
# Contract, the same for every OpenLumind app bridge (app-scripting/SKILL.md):
#   HTTP on 127.0.0.1:47621 only. Every request carries the header line stored in ~/.openlumind/app-bridges/auth-header
#   (created here on first start, readable by this user only); curl sends it with -H @file so the token is never on a
#   command line. Requests from a browser page (Origin / Sec-Fetch-*) or for another Host are refused.
#     GET  /ping     app, version, the open model
#     POST /run      body = Ruby; runs as ONE undo step that is rolled back if it raises (?undo=0 opts out, ?name= labels it)
#     POST /look     JSON body {"out": "/abs/x.png", "views": "iso,top", "w": 1280, "h": 800} -> PNG files of the model
#     GET  /summary  what is in the model
#   200 {"ok":true,...} on success; 4xx/5xx {"ok":false,"error":...} otherwise, so `curl --fail-with-body` exits non-zero.
#
# Why it looks like this:
#   - SketchUp's Ruby API only works on the main thread, and Ruby threads barely run inside SketchUp. So there is no
#     server thread: a UI timer polls a non-blocking socket every 0.1 s and runs each request right there.
#   - Each /run is one operation (start_operation / commit_operation): one Undo in SketchUp takes back one step of the
#     agent's, and a step that raises halfway leaves no half-built geometry behind (abort_operation).
#   - Variables and methods from one /run are there in the next (one binding on a private object), the way a console
#     session works; `def` lands on that object, not on Object, so it cannot clash with other extensions.
#   - Written for the Ruby that SketchUp 2017 ships (2.2): no safe navigation, no `exception: false`, no Hash#transform_*.
require 'socket'
require 'json'
require 'stringio'
require 'securerandom'
require 'fileutils'
require 'uri'

module OpenLumindBridge
  BRIDGE = 1
  # The port is fixed so the skill can name it; OPENLUMIND_SKETCHUP_PORT only exists for the bridge's own tests.
  PORT = (ENV['OPENLUMIND_SKETCHUP_PORT'] || 47621).to_i
  DIR = File.join(Dir.home, '.openlumind', 'app-bridges')
  AUTH = File.join(DIR, 'auth-header')
  STATUS = File.join(DIR, 'sketchup.json')
  HEADER = 'X-OpenLumind-Token'
  MAX_BODY = 16 * 1024 * 1024
  MAX_TEXT = 20_000
  VIEWS = {
    'iso'   => [[-1, -1, 1], [0, 0, 1], true],
    'top'   => [[0, 0, 1], [0, 1, 0], false],
    'front' => [[0, -1, 0], [0, 0, 1], false],
    'back'  => [[0, 1, 0], [0, 0, 1], false],
    'left'  => [[-1, 0, 0], [0, 0, 1], false],
    'right' => [[1, 0, 0], [0, 0, 1], false],
  }

  # The object the agent's code runs on: a few shortcuts, and a home for its variables and methods.
  class Sandbox
    def model
      Sketchup.active_model
    end

    def ents
      Sketchup.active_model.active_entities
    end

    def sel
      Sketchup.active_model.selection
    end
  end

  class << self
    def start
      stop
      @token = ensure_token
      @server = TCPServer.new('127.0.0.1', PORT)
      @timer = UI.start_timer(0.1, true) { poll }
      write_status('listening' => true)
      true
    rescue Exception => e # rubocop:disable Lint/RescueException -- never let the bridge break SketchUp's startup
      @server.close if @server && !@server.closed?
      @server = nil
      write_status('listening' => false, 'error' => "#{e.class}: #{e.message}")
      false
    end

    def stop
      UI.stop_timer(@timer) if @timer
      @timer = nil
      @server.close if @server && !@server.closed?
      @server = nil
      write_status('listening' => false) if @token
    rescue StandardError
      @server = nil
    end

    def listening?
      !@server.nil? && !@server.closed?
    end

    private

    def ensure_token
      FileUtils.mkdir_p(DIR)
      begin
        File.open(AUTH, File::WRONLY | File::CREAT | File::EXCL, 0o600) { |f| f.write("#{HEADER}: #{SecureRandom.hex(24)}\n") }
      rescue Errno::EEXIST
        nil # another bridge (or an earlier start) made it: every bridge on this computer shares one token
      end
      token = File.read(AUTH)[/#{HEADER}:\s*([0-9A-Fa-f]{32,})/, 1]
      raise "#{AUTH} does not hold a token; delete it and load the bridge again" unless token
      token
    end

    def write_status(extra)
      FileUtils.mkdir_p(DIR)
      info = {
        'app' => 'SketchUp', 'version' => (Sketchup.version rescue nil), 'bridge' => BRIDGE, 'port' => PORT,
        'pid' => Process.pid, 'file' => __FILE__, 'at' => Time.now.utc.strftime('%Y-%m-%dT%H:%M:%SZ'),
      }.merge(extra)
      File.open(STATUS, 'w') { |f| f.write(JSON.generate(info)) }
    rescue StandardError
      nil
    end

    def poll
      return if @busy || !listening?
      @busy = true
      8.times do
        begin
          client = @server.accept_nonblock
        rescue IO::WaitReadable, Errno::EINTR
          break
        end
        serve(client)
      end
    rescue Exception => e # rubocop:disable Lint/RescueException -- a timer block that raises keeps raising every tick
      write_status('listening' => listening?, 'last_error' => "#{e.class}: #{e.message}")
    ensure
      @busy = false
    end

    def serve(client)
      req = read_request(client)
      status, body = req ? route(req) : [400, err('could not read an HTTP request')]
      respond(client, status, body)
    rescue Exception => e # rubocop:disable Lint/RescueException
      begin
        respond(client, 500, err("bridge: #{e.class}: #{e.message}"))
      rescue StandardError
        nil
      end
    ensure
      begin
        client.close
      rescue StandardError
        nil
      end
    end

    def read_request(client)
      buf = ''.b
      deadline = Time.now + 15
      until (head_end = buf.index("\r\n\r\n"))
        return nil if buf.bytesize > 65_536
        chunk = read_some(client, deadline)
        return nil unless chunk
        buf << chunk
      end
      lines = buf[0, head_end].force_encoding('UTF-8').split("\r\n")
      verb, target = lines.shift.to_s.split(' ', 3)
      headers = {}
      lines.each do |line|
        key, value = line.split(':', 2)
        headers[key.strip.downcase] = value.to_s.strip if value
      end
      length = headers['content-length'].to_i
      return nil if length < 0 || length > MAX_BODY
      body = buf[(head_end + 4)..-1] || ''.b
      # curl waits up to a second for this before sending a big body.
      client.write("HTTP/1.1 100 Continue\r\n\r\n") if body.bytesize < length && headers['expect'].to_s.downcase == '100-continue'
      while body.bytesize < length
        chunk = read_some(client, deadline)
        return nil unless chunk
        body << chunk
      end
      path, query = target.to_s.split('?', 2)
      { verb: verb.to_s.upcase, path: path.to_s, query: parse_query(query), headers: headers,
        body: body[0, length].force_encoding('UTF-8') }
    end

    def read_some(io, deadline)
      left = deadline - Time.now
      return nil if left <= 0 || !IO.select([io], nil, nil, left)
      io.read_nonblock(65_536)
    rescue IO::WaitReadable
      retry
    rescue EOFError, Errno::ECONNRESET
      nil
    end

    def parse_query(query)
      out = {}
      query.to_s.split('&').each do |pair|
        key, value = pair.split('=', 2)
        out[URI.decode_www_form_component(key)] = URI.decode_www_form_component(value.to_s) if key && !key.empty?
      end
      out
    end

    def route(req)
      h = req[:headers]
      # A web page can make the browser send requests to 127.0.0.1; browsers always mark those. curl never does.
      return [403, err('requests from a web page are refused')] if h['origin'] || h['sec-fetch-site'] || h['sec-fetch-mode']
      host = h['host'].to_s.sub(/:\d+\z/, '')
      return [403, err("refused Host #{h['host'].inspect}")] unless ['127.0.0.1', 'localhost', '[::1]'].include?(host)
      unless token_ok?(h[HEADER.downcase])
        return [401, err("missing or wrong #{HEADER}: send the header file, curl -H @\"$HOME/.openlumind/app-bridges/auth-header\"")]
      end
      case "#{req[:verb]} #{req[:path]}"
      when 'GET /ping' then [200, ping]
      when 'POST /run' then run(req[:body], req[:query])
      when 'POST /look', 'GET /look'
        opts = options(req)
        opts ? look(opts) : [400, err('the /look body must be a JSON object like {"out": "/abs/look.png"}')]
      when 'GET /summary', 'POST /summary' then summary
      else [404, err("no #{req[:verb]} #{req[:path]}: use GET /ping, POST /run, POST /look, GET /summary")]
      end
    end

    def token_ok?(given)
      given = given.to_s
      return false unless @token && given.bytesize == @token.bytesize
      diff = 0
      given.bytes.zip(@token.bytes) { |a, b| diff |= a ^ b }
      diff.zero?
    end

    # /look reads its options from a JSON body (paths with spaces or Chinese need no URL encoding) or from the query.
    def options(req)
      opts = req[:query].dup
      body = req[:body].to_s.strip
      return opts if body.empty?
      parsed = JSON.parse(body)
      parsed.is_a?(Hash) ? opts.merge(parsed) : nil
    rescue JSON::ParserError
      nil
    end

    def ping
      m = Sketchup.active_model
      { 'ok' => true, 'app' => 'SketchUp', 'version' => Sketchup.version, 'bridge' => BRIDGE, 'pid' => Process.pid,
        'model' => m ? { 'title' => m.title, 'path' => m.path, 'modified' => m.modified? } : nil }
    end

    def sandbox_binding
      @binding ||= Sandbox.new.instance_eval { binding }
    end

    def run(code, query)
      model = Sketchup.active_model
      undo = model && query['undo'] != '0'
      label = query['name'].to_s.empty? ? 'OpenLumind' : query['name']
      out = StringIO.new
      old_out = $stdout
      old_err = $stderr
      started = Time.now
      open_op = false
      begin
        if undo
          model.start_operation(label, true)
          open_op = true
        end
        $stdout = out
        $stderr = out
        value = eval(code, sandbox_binding, '(openlumind)', 1) # rubocop:disable Security/Eval -- running the agent's code is the point
        $stdout = old_out
        $stderr = old_err
        if open_op
          model.commit_operation
          open_op = false
        end
        [200, { 'ok' => true, 'value' => clip(inspect_of(value)), 'json' => plain(value), 'out' => clip(out.string),
                'ms' => elapsed(started) }]
      rescue Exception => e # rubocop:disable Lint/RescueException -- SyntaxError and SystemExit must not escape into SketchUp
        $stdout = old_out
        $stderr = old_err
        rolled_back = false
        if open_op
          begin
            model.abort_operation
            rolled_back = true
          rescue StandardError
            rolled_back = false
          end
        end
        [500, { 'ok' => false, 'error' => clip("#{e.class}: #{e.message}"), 'at' => where(e), 'out' => clip(out.string),
                'rolled_back' => rolled_back, 'ms' => elapsed(started) }]
      ensure
        $stdout = old_out
        $stderr = old_err
      end
    end

    def look(opts)
      model = Sketchup.active_model
      return [409, err('no model is open in SketchUp')] unless model
      out = opts['out'].to_s
      return [400, err('"out" must be an absolute path for the PNG')] unless absolute?(out)
      w = bounded(opts['w'] || 1280)
      h = bounded(opts['h'] || 800)
      names = (opts['views'].to_s.strip.empty? ? 'current' : opts['views'].to_s).split(',').map(&:strip).reject(&:empty?)
      unknown = names - VIEWS.keys - ['current']
      return [400, err("unknown views #{unknown.join(', ')}: use current, #{VIEWS.keys.join(', ')}")] unless unknown.empty?
      transparent = [true, 1, '1', 'true'].include?(opts['transparent'])
      view = model.active_view
      saved = save_camera(view.camera)
      moved = false
      files = []
      FileUtils.mkdir_p(File.dirname(out))
      begin
        names.each do |name|
          path = names.size == 1 ? out : out.sub(/(\.png)?\z/i, "-#{name}.png")
          unless name == 'current'
            aim(view, model, name)
            moved = true
          end
          write_png(view, path, w, h, transparent)
          files << path
        end
      ensure
        restore_camera(view, saved) if moved
      end
      [200, { 'ok' => true, 'files' => files, 'w' => w, 'h' => h }]
    end

    def aim(view, model, name)
      dir, up, perspective = VIEWS[name]
      bounds = model.bounds
      target = bounds.empty? ? Geom::Point3d.new(0, 0, 0) : bounds.center
      reach = Geom::Vector3d.new(*dir)
      reach.length = [bounds.empty? ? 100.0 : bounds.diagonal.to_f, 1.0].max * 2
      camera = Sketchup::Camera.new(target.offset(reach), target, Geom::Vector3d.new(*up))
      camera.perspective = perspective
      view.camera = camera
      view.zoom_extents
    end

    def save_camera(camera)
      fov = camera.perspective? ? (camera.fov rescue nil) : nil
      height = camera.perspective? ? nil : (camera.height rescue nil)
      { eye: camera.eye, target: camera.target, up: camera.up, perspective: camera.perspective?, fov: fov, height: height }
    end

    def restore_camera(view, saved)
      camera = Sketchup::Camera.new(saved[:eye], saved[:target], saved[:up])
      camera.perspective = saved[:perspective]
      camera.fov = saved[:fov] if saved[:perspective] && saved[:fov]
      camera.height = saved[:height] if !saved[:perspective] && saved[:height]
      view.camera = camera
    end

    def write_png(view, path, w, h, transparent)
      ok = begin
        view.write_image(filename: path, width: w, height: h, antialias: true, transparent: transparent)
      rescue ArgumentError, TypeError
        view.write_image(path, w, h, true) # before the options hash existed
      end
      raise "SketchUp did not write #{path}" unless ok && File.exist?(path)
    end

    def summary
      m = Sketchup.active_model
      return [409, err('no model is open in SketchUp')] unless m
      top = Hash.new(0)
      m.entities.each { |e| top[e.typename] += 1 }
      inside = Hash.new(0)
      components = []
      m.definitions.each do |d|
        next if d.image?
        d.entities.each { |e| inside[e.typename] += 1 }
        components << { 'name' => d.name, 'instances' => d.instances.size } unless d.group?
      end
      objects = m.entities.select { |e| e.is_a?(Sketchup::Group) || e.is_a?(Sketchup::ComponentInstance) }.first(60).map do |e|
        name = e.name.to_s.empty? && e.respond_to?(:definition) ? e.definition.name : e.name
        { 'type' => e.typename, 'name' => name, 'tag' => e.layer.name, 'size_mm' => size_mm(e.bounds) }
      end
      bounds = m.bounds
      [200, {
        'ok' => true, 'title' => m.title, 'path' => m.path, 'modified' => m.modified?,
        'units' => units(m), 'bounds_mm' => bounds.empty? ? nil : { 'min' => mm(bounds.min), 'max' => mm(bounds.max), 'size' => size_mm(bounds) },
        'top_level' => top, 'geometry_in_definitions' => inside, 'objects' => objects,
        'components' => components.first(60), 'tags' => m.layers.map { |l| l.name },
        'materials' => m.materials.map { |x| x.display_name }.first(80), 'scenes' => m.pages.map { |p| p.name },
        'selection' => m.selection.size,
      }]
    end

    def units(m)
      %w[inches feet mm cm m][m.options['UnitsOptions']['LengthUnit'].to_i] || 'unknown'
    rescue StandardError
      'unknown'
    end

    def mm(point)
      point.to_a.map { |v| v.to_mm.round(1) }
    end

    def size_mm(bounds)
      [bounds.width, bounds.height, bounds.depth].map { |v| v.to_mm.round(1) }
    end

    def plain(value, depth = 0)
      return inspect_of(value) if depth > 6
      if defined?(::Length) && value.is_a?(::Length)
        value.to_f
      elsif defined?(::Geom) && (value.is_a?(::Geom::Point3d) || value.is_a?(::Geom::Vector3d))
        value.to_a.map(&:to_f)
      else
        case value
        when nil, true, false, Integer then value
        when Float then value.finite? ? value : value.to_s
        when Numeric then value.to_f
        when String then text(value)
        when Symbol then value.to_s
        when Array then value.first(500).map { |x| plain(x, depth + 1) }
        when Hash then Hash[value.first(500).map { |k, x| [k.to_s, plain(x, depth + 1)] }]
        else clip(inspect_of(value))
        end
      end
    end

    def inspect_of(value)
      value.inspect
    rescue StandardError
      "#<#{value.class}>"
    end

    # JSON.generate raises on bytes that are not UTF-8 (a model path in the system code page, binary from a file):
    # encode / scrub here so one odd string does not turn a good result into "could not be encoded".
    def text(value)
      s = value.to_s
      s = if s.encoding == Encoding::UTF_8 || s.encoding == Encoding::BINARY
            s.dup.force_encoding('UTF-8')
          else
            s.encode('UTF-8', invalid: :replace, undef: :replace)
          end
      s = s.scrub('?') unless s.valid_encoding?
      s.length > MAX_TEXT ? s[0, MAX_TEXT] : s
    end

    def clip(value)
      s = text(value.to_s)
      s.length >= MAX_TEXT ? "#{s}… (cut at #{MAX_TEXT} characters)" : s
    end

    def where(error)
      (error.backtrace || []).select { |line| line.include?('(openlumind)') }.first(5)
    end

    def elapsed(started)
      ((Time.now - started) * 1000).round
    end

    def bounded(value)
      [[value.to_i, 64].max, 8000].min
    end

    def absolute?(path)
      path.start_with?('/') || !(path =~ %r{\A[A-Za-z]:[\\/]}).nil?
    end

    def err(message)
      { 'ok' => false, 'error' => message }
    end

    def respond(client, status, body)
      json = begin
        JSON.generate(body)
      rescue StandardError => e
        JSON.generate('ok' => false, 'error' => "the reply could not be encoded: #{e.message}")
      end
      reason = { 200 => 'OK', 400 => 'Bad Request', 401 => 'Unauthorized', 403 => 'Forbidden', 404 => 'Not Found',
                 409 => 'Conflict', 500 => 'Internal Server Error' }[status] || 'Error'
      client.write("HTTP/1.1 #{status} #{reason}\r\nContent-Type: application/json; charset=utf-8\r\n" \
                   "Content-Length: #{json.bytesize}\r\nConnection: close\r\n\r\n#{json}")
    end
  end
end

OpenLumindBridge.start
