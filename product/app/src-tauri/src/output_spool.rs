use std::collections::VecDeque;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::PathBuf;

pub(crate) const SPOOL_LIMIT: usize = 2 * 1024 * 1024;
const PREVIEW: usize = 16 * 1024;
/// 终端历史保留的硬上限。超过后一次裁掉最旧的 10 万行——逐行裁剪会在每次 append
/// 时重写整个文件，1M 行的量级下那就是每来一行输出卡一次。
pub(crate) const MAX_HISTORY_LINES: u64 = 1_000_000;
const HISTORY_TRIM_LINES: u64 = 100_000;
/// 行号索引的稀疏粒度：每 1024 行记一个文件偏移。1M 行只需 ~977 个索引项，
/// 页读取最多回扫 1024 行；全量行索引会白占 8 MB/会话。
const CHECKPOINT_EVERY_LINES: u64 = 1024;
/// 一次页读取的字节上限。前端拖拽/翻页拿的是一页，不是整份历史。
pub(crate) const MAX_PAGE_BYTES: usize = 4 * 1024 * 1024;

/// 一页终端磁盘历史。`start`/`next` 的单位由调用方选择的模式决定：
/// 字节模式是字节偏移，行模式是行号（0 起）。
pub(crate) struct SpoolPage {
    pub text: String,
    pub start: u64,
    pub next: u64,
    pub total: u64,
    pub total_bytes: u64,
    pub total_lines: u64,
    pub dropped_lines: u64,
    /// 本页已经到达历史末尾。
    pub complete: bool,
    /// 因为页大小限制而提前停止（后面还有内容）。
    pub truncated: bool,
}

pub(crate) struct OutputSpool {
    memory: Vec<u8>,
    tail: VecDeque<u8>,
    file: Option<std::fs::File>,
    pub(crate) path: Option<PathBuf>,
    lines: u64,
    total_bytes: u64,
    /// 终端会话从第一条输出起就落盘，重载/翻页能读全部历史；任务捕获仍按
    /// 2 MB / 30k 行阈值触发，不为每条小命令建文件。
    persistent: bool,
    /// (绝对行号, 该行起始字节偏移)；行号从 0 起。
    checkpoints: Vec<(u64, u64)>,
    /// 因保留上限被裁掉的历史行数（仍然计入历史总行号）。
    dropped_lines: u64,
}

impl OutputSpool {
    pub(crate) fn new() -> Self {
        Self {
            memory: Vec::new(),
            tail: VecDeque::new(),
            file: None,
            path: None,
            lines: 0,
            total_bytes: 0,
            persistent: false,
            checkpoints: Vec::new(),
            dropped_lines: 0,
        }
    }

    /// 终端 PTY 用：输出一产生就写私有临时文件，内存只保留 64 KiB 实时窗口
    /// （由 terminal.rs 的 scrollback 独立维护）和 16 KiB 预览。
    pub(crate) fn new_persistent() -> Self {
        let mut spool = Self::new();
        spool.persistent = true;
        spool
    }

    pub(crate) fn is_persistent(&self) -> bool {
        self.persistent
    }

    /// 已捕获的字节总数（原始字节，不是字符数、不是行数）。回执里的「N 字节」
    /// 必须能回答「到底收了多少输出」，而不是按行或按字符估。
    pub(crate) fn total_bytes(&self) -> u64 {
        self.total_bytes
    }

    fn ensure_file(&mut self) -> Result<(), String> {
        if self.file.is_some() {
            return Ok(());
        }
        let dir = std::env::temp_dir().join(format!("openlumind-spool-{}", uuid::Uuid::new_v4()));
        let mut builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        { use std::os::unix::fs::DirBuilderExt; builder.mode(0o700); }
        builder.create(&dir).map_err(|_| "OUTPUT_SPOOL: cannot create private directory")?;
        let path = dir.join("output.log");
        let mut options = std::fs::OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        { use std::os::unix::fs::OpenOptionsExt; options.mode(0o600); }
        let mut file = options.open(&path).map_err(|_| "OUTPUT_SPOOL: cannot create file")?;
        file.write_all(&self.memory).map_err(|_| "OUTPUT_SPOOL: initial write failed")?;
        self.memory.truncate(PREVIEW);
        self.path = Some(path);
        self.file = Some(file);
        Ok(())
    }

    pub(crate) fn append(&mut self, bytes: &[u8]) -> Result<(), String> {
        let projected_lines = self.lines + bytes.iter().filter(|byte| **byte == b'\n').count() as u64;
        if self.file.is_none()
            && (self.persistent || self.memory.len() + bytes.len() > SPOOL_LIMIT || projected_lines > 30_000)
        {
            self.ensure_file()?;
        }
        let start = self.total_bytes;
        if let Some(file) = self.file.as_mut() {
            file.write_all(bytes).map_err(|_| "OUTPUT_SPOOL: write failed")?;
            // 只留开头 16 KiB 作为小输出的预览；完整内容在磁盘上。
            if self.memory.len() < PREVIEW {
                let take = (PREVIEW - self.memory.len()).min(bytes.len());
                self.memory.extend_from_slice(&bytes[..take]);
            }
        } else {
            self.memory.extend_from_slice(bytes);
        }
        let mut line = self.lines;
        for (index, byte) in bytes.iter().enumerate() {
            if *byte == b'\n' {
                line += 1;
                if line % CHECKPOINT_EVERY_LINES == 0 {
                    self.checkpoints.push((line, start + index as u64 + 1));
                }
            }
        }
        self.lines = line;
        self.total_bytes = start + bytes.len() as u64;
        self.tail.extend(bytes);
        while self.tail.len() > PREVIEW { self.tail.pop_front(); }
        if self.lines > MAX_HISTORY_LINES {
            self.trim_front_lines(MAX_HISTORY_LINES - HISTORY_TRIM_LINES)?;
        }
        Ok(())
    }

    pub(crate) fn finish(mut self) -> Result<(Vec<u8>, Option<String>), String> {
        if let Some(file) = self.file.as_mut() {
            file.sync_data().map_err(|_| "OUTPUT_SPOOL: flush failed")?;
            self.memory.extend_from_slice(b"\n[... full output spooled; final output follows ...]\n");
            self.memory.extend(self.tail);
        }
        Ok((self.memory, self.path.map(|path| path.to_string_lossy().into_owned())))
    }

    /// 按字节偏移读一页。起始偏移会向前跳过 UTF-8 续字节，避免页首出现 ``。
    pub(crate) fn page_bytes(&self, offset: u64, max_bytes: usize) -> Result<SpoolPage, String> {
        let max_bytes = max_bytes.clamp(1, MAX_PAGE_BYTES);
        if let Some(path) = self.path.as_ref() {
            let mut file = std::fs::File::open(path)
                .map_err(|error| format!("TERM_HISTORY_READ: {error}"))?;
            let len = file.metadata().map_err(|error| format!("TERM_HISTORY_READ: {error}"))?.len();
            let mut start = offset.min(len);
            if start < len {
                let mut probe = [0u8; 4];
                file.seek(SeekFrom::Start(start)).map_err(|error| format!("TERM_HISTORY_READ: {error}"))?;
                let read = file.read(&mut probe).map_err(|error| format!("TERM_HISTORY_READ: {error}"))?;
                let mut skip = 0;
                while skip < read && probe[skip] & 0xC0 == 0x80 { skip += 1; }
                start += skip as u64;
            }
            file.seek(SeekFrom::Start(start)).map_err(|error| format!("TERM_HISTORY_READ: {error}"))?;
            let mut buf = vec![0u8; max_bytes + 4];
            let read = file.read(&mut buf).map_err(|error| format!("TERM_HISTORY_READ: {error}"))?;
            let limit = read.min(max_bytes);
            let mut take = complete_utf8_prefix(&buf[..limit]);
            // 页首就是一个完整字符但长度超过 max_bytes 时（极小的页），宁可 lossy 也不返回空页，
            // 否则调用方按 next 前进会原地打转。
            if take == 0 && limit > 0 { take = limit; }
            let text = String::from_utf8_lossy(&buf[..take]).into_owned();
            let next = start + take as u64;
            return Ok(SpoolPage {
                text,
                start,
                next,
                total: len,
                total_bytes: len,
                total_lines: self.lines,
                dropped_lines: self.dropped_lines,
                complete: next >= len,
                truncated: next < len,
            });
        }
        let len = self.memory.len() as u64;
        let mut start = offset.min(len) as usize;
        while start < self.memory.len() && self.memory[start] & 0xC0 == 0x80 { start += 1; }
        let limit = (start + max_bytes).min(self.memory.len());
        let mut take = complete_utf8_prefix(&self.memory[start..limit]);
        if take == 0 && limit > start { take = limit - start; }
        let end = start + take;
        Ok(SpoolPage {
            text: String::from_utf8_lossy(&self.memory[start..end]).into_owned(),
            start: start as u64,
            next: end as u64,
            total: len,
            total_bytes: len,
            total_lines: self.lines,
            dropped_lines: self.dropped_lines,
            complete: end as u64 >= len,
            truncated: (end as u64) < len,
        })
    }

    /// 按行号读一页。`start_line` 是 0 起的行号；返回的 `next` 是下一行行号。
    /// 单行超过页字节上限时会截断该行并前进到下一行，避免同一页反复从行首开始。
    pub(crate) fn page_lines(&self, start_line: u64, want_lines: u64, max_bytes: usize) -> Result<SpoolPage, String> {
        let max_lines = want_lines.clamp(1, 50_000);
        let max_bytes = max_bytes.clamp(1, MAX_PAGE_BYTES);
        // 行号是绝对序号：裁剪不会重新编号，只是把 `droppedLines` 之前的行标成不可读。
        // 从 0 开始翻页时钳到第一条仍在磁盘上的行，避免把保留内容错标成第 0 行。
        let start_line = start_line.clamp(self.dropped_lines, self.lines);
        let Some(path) = self.path.as_ref() else {
            return Ok(self.page_lines_memory(start_line, max_lines, max_bytes));
        };
        let mut file = std::fs::File::open(path)
            .map_err(|error| format!("TERM_HISTORY_READ: {error}"))?;
        let (mut line, offset) = checkpoint_before(&self.checkpoints, start_line);
        file.seek(SeekFrom::Start(offset))
            .map_err(|error| format!("TERM_HISTORY_READ: {error}"))?;
        let mut out: Vec<u8> = Vec::new();
        let mut next = start_line;
        let mut buf = [0u8; 64 * 1024];
        let mut stopped_by_bytes = false;
        'read: loop {
            let read = file.read(&mut buf).map_err(|error| format!("TERM_HISTORY_READ: {error}"))?;
            if read == 0 {
                break;
            }
            let mut index = 0;
            while index < read {
                let newline = buf[index..read].iter().position(|byte| *byte == b'\n');
                let end = newline.map(|position| index + position + 1).unwrap_or(read);
                if line >= start_line {
                    let segment = &buf[index..end];
                    if out.len() + segment.len() > max_bytes {
                        let take = max_bytes.saturating_sub(out.len());
                        out.extend_from_slice(&segment[..take]);
                        // 行模式不从行中间续读：这一行算作已消费，否则下一轮会死循环。
                        next = line + 1;
                        stopped_by_bytes = true;
                        break 'read;
                    }
                    out.extend_from_slice(segment);
                    if newline.is_some() {
                        line += 1;
                        next = line;
                        if next >= start_line + max_lines {
                            break 'read;
                        }
                    }
                } else if newline.is_some() {
                    line += 1;
                }
                index = end;
            }
        }
        let complete = next >= self.lines;
        Ok(SpoolPage {
            text: String::from_utf8_lossy(&out).into_owned(),
            start: start_line,
            next,
            total: self.lines,
            total_bytes: self.total_bytes,
            total_lines: self.lines,
            dropped_lines: self.dropped_lines,
            complete,
            truncated: !complete || stopped_by_bytes,
        })
    }

    fn page_lines_memory(&self, start_line: u64, max_lines: u64, max_bytes: usize) -> SpoolPage {
        let bytes = &self.memory;
        let mut line = 0u64;
        let mut offset = 0usize;
        while line < start_line && offset < bytes.len() {
            match bytes[offset..].iter().position(|byte| *byte == b'\n') {
                Some(position) => { offset += position + 1; line += 1; }
                None => { offset = bytes.len(); }
            }
        }
        let begin = offset;
        let mut next = start_line;
        while next < start_line + max_lines && offset < bytes.len() {
            match bytes[offset..].iter().position(|byte| *byte == b'\n') {
                Some(position) => {
                    offset += position + 1;
                    next += 1;
                    if offset - begin >= max_bytes { break; }
                }
                None => { offset = bytes.len(); }
            }
        }
        let end = offset.min(begin + max_bytes);
        SpoolPage {
            text: String::from_utf8_lossy(&bytes[begin..end]).into_owned(),
            start: start_line,
            next,
            total: self.lines,
            total_bytes: self.total_bytes,
            total_lines: self.lines,
            dropped_lines: self.dropped_lines,
            complete: next >= self.lines,
            truncated: next < self.lines || end < bytes.len(),
        }
    }

    /// 裁掉最旧的历史，只保留最近 `keep_last` 行（从行索引回退到最近的检查点，
    /// 实际可能多留不到 1024 行）。文件用同目录临时文件 + rename 原子替换。
    pub(crate) fn trim_front_lines(&mut self, keep_last: u64) -> Result<(), String> {
        let Some(path) = self.path.clone() else { return Ok(()); };
        let keep_last = keep_last.max(1);
        if self.lines <= keep_last {
            return Ok(());
        }
        let keep_from = self.lines - keep_last;
        let (keep_from_line, keep_from_offset) = checkpoint_before(&self.checkpoints, keep_from);
        if keep_from_line == 0 && keep_from_offset == 0 {
            // 还没跨过第一个检查点；本轮不裁，等下一批输出再试。
            return Ok(());
        }
        let tmp = path.with_extension(format!("trim-{}", uuid::Uuid::new_v4()));
        let mut source = std::fs::File::open(&path)
            .map_err(|error| format!("TERM_HISTORY_TRIM: {error}"))?;
        source.seek(SeekFrom::Start(keep_from_offset))
            .map_err(|error| format!("TERM_HISTORY_TRIM: {error}"))?;
        let mut options = std::fs::OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        { use std::os::unix::fs::OpenOptionsExt; options.mode(0o600); }
        let mut target = options.open(&tmp).map_err(|error| format!("TERM_HISTORY_TRIM: {error}"))?;
        // 保留内容的第一行就是新文件第 0 字节；没有这个锚点，按绝对行号翻页时会
        // 回退到 (0,0) 并把整段保留内容当成更早的行跳过。
        let mut checkpoints: Vec<(u64, u64)> = vec![(keep_from_line, 0)];
        let mut line = keep_from_line;
        let mut new_bytes = 0u64;
        let mut buf = [0u8; 64 * 1024];
        loop {
            let read = source.read(&mut buf).map_err(|error| format!("TERM_HISTORY_TRIM: {error}"))?;
            if read == 0 { break; }
            target.write_all(&buf[..read]).map_err(|error| format!("TERM_HISTORY_TRIM: {error}"))?;
            for (index, byte) in buf[..read].iter().enumerate() {
                if *byte == b'\n' {
                    line += 1;
                    if line % CHECKPOINT_EVERY_LINES == 0 {
                        checkpoints.push((line, new_bytes + index as u64 + 1));
                    }
                }
            }
            new_bytes += read as u64;
        }
        target.sync_data().map_err(|error| format!("TERM_HISTORY_TRIM: {error}"))?;
        drop(target);
        std::fs::rename(&tmp, &path).map_err(|error| {
            let _ = std::fs::remove_file(&tmp);
            format!("TERM_HISTORY_TRIM: {error}")
        })?;
        let mut options = std::fs::OpenOptions::new();
        options.append(true);
        self.file = Some(options.open(&path).map_err(|error| format!("TERM_HISTORY_TRIM: {error}"))?);
        self.checkpoints = checkpoints;
        self.total_bytes = new_bytes;
        self.dropped_lines = self.dropped_lines.saturating_add(keep_from_line);
        self.lines = line;
        // 保留开头 16 KiB 作为小输出预览（新文件里只有被保留的尾部）。
        self.memory.clear();
        if new_bytes > 0 {
            let mut reader = std::fs::File::open(&path).map_err(|error| format!("TERM_HISTORY_TRIM: {error}"))?;
            let mut head = vec![0u8; PREVIEW.min(new_bytes as usize)];
            let read = reader.read(&mut head).map_err(|error| format!("TERM_HISTORY_TRIM: {error}"))?;
            self.memory.extend_from_slice(&head[..read]);
        }
        Ok(())
    }
}

/// `bytes` 里完整 UTF-8 前缀的长度。尾部半个字符（`error_len() == None`）不算；
/// 真正的非法字节则原样交给 `from_utf8_lossy`，不能因为一个坏字节丢掉整页。
fn complete_utf8_prefix(bytes: &[u8]) -> usize {
    match std::str::from_utf8(bytes) {
        Ok(_) => bytes.len(),
        Err(error) if error.error_len().is_none() => error.valid_up_to(),
        Err(_) => bytes.len(),
    }
}

fn checkpoint_before(checkpoints: &[(u64, u64)], line: u64) -> (u64, u64) {
    let index = checkpoints.partition_point(|(checkpoint_line, _)| *checkpoint_line <= line);
    if index == 0 { (0, 0) } else { checkpoints[index - 1] }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn large_output_keeps_every_byte_and_the_final_error() {
        let mut spool = OutputSpool::new();
        let mut bytes = vec![b'x'; SPOOL_LIMIT + 1];
        bytes.extend_from_slice(b"\nFINAL ERROR\n");
        for chunk in bytes.chunks(8192) { spool.append(chunk).unwrap(); }
        let (preview, path) = spool.finish().unwrap();
        let path = PathBuf::from(path.unwrap());
        assert!(std::fs::read(&path).unwrap() == bytes);
        assert!(preview.ends_with(b"FINAL ERROR\n"));
        assert!(preview.len() < 33_000);
        #[cfg(unix)]
        { use std::os::unix::fs::PermissionsExt; assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600); }
        std::fs::remove_file(&path).unwrap();
        std::fs::remove_dir(path.parent().unwrap()).unwrap();
    }

    /// 回执里的「N 字节」只能是真实字节数：跨块累加，且落盘之后仍然要算全量，
    /// 不能只算留在 preview 里的那一小段。中文按 UTF-8 是 3 字节/字，不是 1 个字符。
    #[test]
    fn total_bytes_counts_every_chunk_before_and_after_spooling() {
        let mut spool = OutputSpool::new();
        assert_eq!(spool.total_bytes(), 0);
        spool.append("中文".as_bytes()).unwrap();
        assert_eq!(spool.total_bytes(), 6);
        spool.append(&vec![b'x'; SPOOL_LIMIT]).unwrap();
        assert_eq!(spool.total_bytes(), (SPOOL_LIMIT + 6) as u64);
        assert!(spool.path.is_some());
        spool.append(b"tail").unwrap();
        assert_eq!(spool.total_bytes(), (SPOOL_LIMIT + 10) as u64);
        let (_, path) = spool.finish().unwrap();
        let path = PathBuf::from(path.unwrap());
        std::fs::remove_file(&path).unwrap();
        std::fs::remove_dir(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn line_threshold_spools_and_small_output_stays_inline() {
        let mut spool = OutputSpool::new();
        spool.append(b"small").unwrap();
        assert_eq!(spool.finish().unwrap(), (b"small".to_vec(), None));
        let mut spool = OutputSpool::new();
        spool.append(&vec![b'\n'; 30_001]).unwrap();
        let (_, path) = spool.finish().unwrap();
        let path = PathBuf::from(path.unwrap());
        std::fs::remove_file(&path).unwrap();
        std::fs::remove_dir(path.parent().unwrap()).unwrap();
    }

    fn cleanup(spool: &OutputSpool) {
        if let Some(path) = &spool.path {
            let _ = std::fs::remove_file(path);
            if let Some(parent) = path.parent() { let _ = std::fs::remove_dir(parent); }
        }
    }

    #[test]
    fn persistent_history_pages_chinese_and_progress_output_by_line_and_offset() {
        let mut spool = OutputSpool::new_persistent();
        let mut expected = String::new();
        for index in 0..3000 {
            let line = format!("第{index:04}行 ▸ progress {index}/3000\r\n");
            expected.push_str(&line);
            spool.append(line.as_bytes()).unwrap();
        }
        assert!(spool.path.is_some(), "persistent spool must write to disk from the first byte");
        assert_eq!(spool.total_bytes, expected.len() as u64);
        assert_eq!(spool.lines, 3000);

        let page = spool.page_lines(0, 10, 64 * 1024).unwrap();
        assert!(page.text.contains("第0000行"));
        assert!(!page.text.contains("第0010行"));
        assert_eq!(page.start, 0);
        assert_eq!(page.next, 10);
        assert!(!page.complete);
        assert!(page.truncated);

        let middle = spool.page_lines(1500, 5, 64 * 1024).unwrap();
        assert!(middle.text.contains("第1500行"));
        assert!(middle.text.contains("第1504行"));
        assert!(!middle.text.contains("第1505行"));
        assert_eq!(middle.next, 1505);

        let tail = spool.page_lines(2990, 100, 64 * 1024).unwrap();
        assert!(tail.text.contains("第2999行"));
        assert!(tail.complete);
        assert_eq!(tail.next, 3000);

        // 字节页从 UTF-8 续字节处开始时必须向前对齐，不能把汉字劈成 。
        let chinese = "终端历史分页".as_bytes();
        let offset = expected.find("第0001行").unwrap() as u64 + 1; // 第二个汉字中间
        let byte_page = spool.page_bytes(offset, 64).unwrap();
        assert!(!byte_page.text.starts_with('\u{FFFD}'), "page must align to a UTF-8 boundary: {:?}", byte_page.text);
        assert!(chinese.len() > 1);
        assert!(byte_page.next > byte_page.start);

        // 截断页明确报告还有内容；最大字节限制生效。
        let capped = spool.page_bytes(0, 32).unwrap();
        assert!(capped.truncated);
        assert!(capped.text.len() <= 32);
        assert_eq!(capped.total_bytes, expected.len() as u64);
        cleanup(&spool);
    }

    #[test]
    fn retention_trim_drops_old_lines_and_keeps_paging_consistent() {
        let mut spool = OutputSpool::new_persistent();
        let mut expected: Vec<String> = Vec::new();
        for index in 0..3000 {
            let line = format!("line-{index:04}\n");
            expected.push(line.clone());
            spool.append(line.as_bytes()).unwrap();
        }
        // 3000 行时最近检查点是 2048；保留 500 行 → 从检查点 2048 开始裁
        // （实际保留 952 行，比要求的多，但绝不会少）。
        spool.trim_front_lines(500).unwrap();
        assert_eq!(spool.dropped_lines, 2048);
        assert_eq!(spool.lines, 3000, "行号是绝对序号，裁剪不重新编号");
        let first = spool.page_lines(0, 1, 4096).unwrap();
        assert_eq!(first.start, 2048, "从 0 翻页要钳到第一条仍在磁盘上的行");
        assert_eq!(first.text, "line-2048\n");
        let last = spool.page_lines(2999, 10, 4096).unwrap();
        assert_eq!(last.text, "line-2999\n");
        assert!(last.complete);
        // 裁剪后追加继续工作，行号与文件偏移仍然对得上。
        spool.append(b"line-3000\n").unwrap();
        assert_eq!(spool.lines, 3001);
        let appended = spool.page_lines(3000, 5, 4096).unwrap();
        assert_eq!(appended.text, "line-3000\n");
        assert!(appended.complete);
        cleanup(&spool);
    }

    #[test]
    fn non_persistent_spools_page_from_memory_until_disk_threshold() {
        let mut spool = OutputSpool::new();
        spool.append("第一行\n第二行\n".as_bytes()).unwrap();
        assert!(spool.path.is_none());
        let page = spool.page_lines(0, 10, 4096).unwrap();
        assert_eq!(page.text, "第一行\n第二行\n");
        assert_eq!(page.next, 2);
        assert!(page.complete);
    }
}
