"""三协议网关工具策略的稳定接线接口。

公开契约：
- ``select_tools(body, headers, mode, policy, parse_names, catalog)`` 返回
  ``(static_names, loadable_names)``，两项都是按请求顺序去重的名称列表；缺少
  ``x-ide-tools`` 时 static_names 来自 catalog()，显式空值则清空 body 工具并返回
  两个空列表。客户端携带的 tools 同时按 policy(mode, name) 过滤。
- ``restrict_aux(body, headers, parse_names, policy)`` 仅原地收紧辅助请求已有工具，
  不合成静态工具；返回值为 None。
- ``prioritize(body, names)`` 在预算裁剪前原地稳定排序 body['tools']，不改变 schema
  或 tool_choice；返回值为 None。

三种 body 均使用顶层 ``tools`` 列表：Chat 项可为 ``{function: {name}}``，Responses
和 Anthropic 项为 ``{name}``。每个函数都原地修改传入 body。"""


def _name(tool):
    """兼容 Chat 的内层 function 和另两种协议的扁平工具名。"""
    if isinstance(tool, dict):
        fn = tool.get('function', tool)
        if isinstance(fn, dict) and isinstance(fn.get('name'), str):
            return fn['name']
    return ''


def _filter_client(body, mode, policy):
    """客户端自带声明也必须通过本次模式检查，避免静态工具被拒后仍然可见。"""
    # 工具声明和强制选择是两条独立输入。仅过滤声明会让上游仍收到禁用工具名。
    forced = _name(body.get('tool_choice')).split('@', 1)[0].strip()
    if forced and not policy(mode, forced):
        body.pop('tool_choice', None)
    if 'tools' not in body:
        return
    allowed = []
    for tool in body['tools'] if isinstance(body['tools'], list) else ():
        name = _name(tool).split('@', 1)[0].strip()
        if name and policy(mode, name):
            allowed.append(tool)
    if allowed:
        body['tools'] = allowed
    else:
        body.pop('tools')
        body.pop('tool_choice', None)


def select_tools(body, headers, mode, policy, parse_names, catalog):
    """返回静态候选和延迟候选。只有缺省时才使用本地目录。"""
    if 'x-ide-tools' in headers:
        names = parse_names(headers.get('x-ide-tools'))
        if not names:
            body.pop('tools', None)
            body.pop('tool_choice', None)
            return [], []
    else:
        names = list(catalog())
    _filter_client(body, mode, policy)
    return names, parse_names(headers.get('x-ide-loadable'))


def restrict_aux(body, headers, parse_names, policy):
    """辅助请求不装配新工具，但仍尊重显式空约束和模式。"""
    if 'x-ide-tools' in headers and not parse_names(headers.get('x-ide-tools')):
        body.pop('tools', None)
        body.pop('tool_choice', None)
    elif (mode := (headers.get('x-ide-mode') or '').strip()):
        _filter_client(body, mode, policy)


def prioritize(body, names):
    """在计数、字节预算裁剪前优先保留本轮所需能力。同组内稳定排序。"""
    tools = body.get('tools')
    if not tools:
        return
    requested = set(names)
    choice = body.get('tool_choice')
    forced = _name(choice)
    body['tools'] = sorted(tools, key=lambda t: (_name(t) != forced, _name(t) not in requested))
