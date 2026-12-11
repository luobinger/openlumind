use std::collections::VecDeque;
use std::io::Write;
use std::path::PathBuf;

pub(crate) const SPOOL_LIMIT: usize = 2 * 1024 * 1024;
const PREVIEW: usize = 16 * 1024;

pub(crate) struct OutputSpool {
    memory: Vec<u8>,
    tail: VecDeque<u8>,
    file: Option<std::fs::File>,
    pub(crate) path: Option<PathBuf>,
    lines: usize,
}

impl OutputSpool {
    pub(crate) fn new() -> Self {
        Self { memory: Vec::new(), tail: VecDeque::new(), file: None, path: None, lines: 0 }
    }

    pub(crate) fn append(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.lines += bytes.iter().filter(|byte| **byte == b'\n').count();
        if self.file.is_none() && (self.memory.len() + bytes.len() > SPOOL_LIMIT || self.lines > 30_000) {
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
        }
        if let Some(file) = self.file.as_mut() {
            file.write_all(bytes).map_err(|_| "OUTPUT_SPOOL: write failed")?;
        } else {
            self.memory.extend_from_slice(bytes);
        }
        self.tail.extend(bytes);
        while self.tail.len() > PREVIEW { self.tail.pop_front(); }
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
}
