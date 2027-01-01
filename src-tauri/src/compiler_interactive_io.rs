//! Small platform-neutral bounded stdin/UTF-8 streaming primitives.

use std::{
    io::{self, Read},
    sync::mpsc::{SyncSender, TrySendError},
};

const MAX_INPUT_BYTES: usize = 16 * 1024;
const MAX_LINE_BYTES: usize = 4096;
const MAX_INPUT_LINES: usize = 256;

#[derive(Default)]
pub(super) struct Input {
    pipe: Option<SyncSender<String>>,
    opened: bool,
    bytes: usize,
    lines: usize,
}

impl Input {
    pub fn open(&mut self, pipe: SyncSender<String>) {
        self.opened = true;
        self.pipe = Some(pipe);
    }

    pub fn accept(&mut self, mut line: String) -> Result<(), String> {
        let Some(pipe) = &self.pipe else {
            return Err("Interactive input is not open.".into());
        };
        if line.bytes().any(|byte| matches!(byte, b'\r' | b'\n')) {
            return Err("Send one line at a time; do not include line endings.".into());
        }
        if line.len() >= MAX_LINE_BYTES {
            return Err("Interactive lines are limited to 4095 UTF-8 bytes.".into());
        }
        let size = line.len() + 1;
        if size > MAX_INPUT_BYTES - self.bytes || self.lines == MAX_INPUT_LINES {
            return Err("Interactive input exceeded the 16 KiB or 256-line limit.".into());
        }
        // One UTF-8 line, including an intentional empty line, with exactly one LF.
        line.push('\n');
        match pipe.try_send(line) {
            Ok(()) => {
                self.bytes += size;
                self.lines += 1;
                Ok(())
            }
            Err(TrySendError::Full(_)) => Err("Input queue is full; retry after it drains.".into()),
            Err(TrySendError::Disconnected(_)) => Err("Scarp closed its input.".into()),
        }
    }

    pub fn close(&mut self) -> Result<(), String> {
        if !self.opened {
            return Err("Interactive input is not ready.".into());
        }
        // No sender is cloned outside this state. Receiver drains accepted
        // lines then observes disconnection and drops the real pipe.
        self.disconnect();
        Ok(())
    }

    pub fn disconnect(&mut self) {
        self.pipe = None;
    }
}

pub(super) fn read_stream<R: Read>(
    mut reader: R,
    limit: usize,
    mut emit: impl FnMut(String),
) -> io::Result<bool> {
    let mut input = [0_u8; 8192];
    let mut carry = Vec::with_capacity(8192 + 3);
    let mut remaining = limit;
    let mut truncated = false;
    loop {
        let size = match reader.read(&mut input) {
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            result => result?,
        };
        if size == 0 {
            break;
        }
        let take = size.min(remaining);
        carry.extend_from_slice(&input[..take]);
        remaining -= take;
        truncated |= take < size;

        let mut consumed = 0;
        let mut text = String::new();
        while consumed < carry.len() {
            match std::str::from_utf8(&carry[consumed..]) {
                Ok(s) => {
                    text.push_str(s);
                    consumed = carry.len();
                }
                Err(error) => {
                    let end = consumed + error.valid_up_to();
                    text.push_str(std::str::from_utf8(&carry[consumed..end]).unwrap_or(""));
                    consumed = end;
                    if let Some(length) = error.error_len() {
                        text.push('\u{fffd}');
                        consumed += length;
                    } else {
                        // Preserve at most three UTF-8 bytes across pipe reads.
                        break;
                    }
                }
            }
        }
        if !text.is_empty() {
            emit(text);
        }
        carry.drain(..consumed);
    }
    if !carry.is_empty() && !truncated {
        emit("\u{fffd}".into());
    }
    Ok(truncated)
}

const OUTPUT_COALESCE: std::time::Duration = std::time::Duration::from_millis(15);
const OUTPUT_EVENT_LIMIT: usize = 4096;
const OUTPUT_LARGE_CHUNK: usize = 8192;

#[derive(Default)]
pub(super) struct OutputBatch {
    pending: [String; 2],
    last_sent: [Option<std::time::Instant>; 2],
    events: usize,
    pub limited: bool,
}

impl OutputBatch {
    pub fn push(&mut self, stream: usize, text: String) {
        if self.events == OUTPUT_EVENT_LIMIT {
            self.limited = true;
        } else {
            self.pending[stream].push_str(&text);
        }
    }

    pub fn drain(
        &mut self,
        now: std::time::Instant,
        force: bool,
        mut emit: impl FnMut(usize, String) -> bool,
    ) -> bool {
        for stream in 0..self.pending.len() {
            if self.pending[stream].is_empty() {
                continue;
            }
            if self.events == OUTPUT_EVENT_LIMIT {
                self.limited = true;
                self.pending[stream].clear();
                continue;
            }
            let due = self.last_sent[stream]
                .map_or(true, |last| now.duration_since(last) >= OUTPUT_COALESCE)
                || self.pending[stream].len() >= OUTPUT_LARGE_CHUNK;
            if force || due {
                if !emit(stream, std::mem::take(&mut self.pending[stream])) {
                    return false;
                }
                self.events += 1;
                self.last_sent[stream] = Some(now);
            }
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{collections::VecDeque, sync::mpsc::sync_channel};

    #[test]
    fn bounded_input_preserves_blank_lines_and_fifo_before_eof() {
        let (tx, rx) = sync_channel(2);
        let mut input = Input::default();
        assert!(input.close().is_err());
        input.open(tx);
        input.accept("नमस्ते".into()).unwrap();
        input.accept(String::new()).unwrap();
        assert!(input.accept("still full".into()).is_err());
        assert!(input.accept("x\r\ny".into()).is_err());
        input.close().unwrap();
        input.close().unwrap();
        assert_eq!(rx.into_iter().collect::<Vec<_>>(), ["नमस्ते\n", "\n"]);
        assert!(input.accept("after EOF".into()).is_err());
    }

    #[test]
    fn utf8_budgets_count_only_successful_writes() {
        let (tx, rx) = sync_channel(1);
        let mut input = Input::default();
        input.open(tx);
        assert!(input.accept("é".repeat(2048)).is_err());
        for _ in 0..4 {
            input.accept(format!("{}x", "é".repeat(2047))).unwrap();
            assert_eq!(rx.recv().unwrap().len(), 4096);
        }
        assert!(input.accept(String::new()).is_err());
    }

    #[test]
    fn sends_first_prompt_immediately_coalesces_and_flushes_tail() {
        let now = std::time::Instant::now();
        let mut batch = OutputBatch::default();
        let mut out = Vec::new();
        let mut send = |stream, text| {
            out.push((stream, text));
            true
        };
        batch.push(0, "Prompt: ".into());
        batch.drain(now, false, &mut send);
        batch.push(0, "one".into());
        batch.drain(now, false, &mut send);
        batch.push(0, " two".into());
        batch.push(1, "warning".into());
        batch.drain(now, false, &mut send);
        batch.drain(now, true, &mut send);
        assert_eq!(
            out,
            [
                (0, "Prompt: ".into()),
                (1, "warning".into()),
                (0, "one two".into())
            ]
        );
    }

    #[test]
    fn event_cap_drops_further_output_and_marks_truncated() {
        let mut batch = OutputBatch::default();
        let now = std::time::Instant::now();
        let mut count = 0;
        for _ in 0..OUTPUT_EVENT_LIMIT + 16 {
            batch.push(0, "x".into());
            batch.drain(now, true, |_, _| {
                count += 1;
                true
            });
        }
        assert_eq!(count, OUTPUT_EVENT_LIMIT);
        assert!(batch.limited);
    }

    #[test]
    fn never_accepts_more_than_256_lines() {
        let (tx, rx) = sync_channel(1);
        let mut input = Input::default();
        input.open(tx);
        for _ in 0..256 {
            input.accept(String::new()).unwrap();
            assert_eq!(rx.recv().unwrap(), "\n");
        }
        assert!(input.accept(String::new()).is_err());
    }

    struct Chunked(VecDeque<Vec<u8>>);
    impl Read for Chunked {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            let Some(chunk) = self.0.pop_front() else {
                return Ok(0);
            };
            buf[..chunk.len()].copy_from_slice(&chunk);
            Ok(chunk.len())
        }
    }

    #[test]
    fn emits_unterminated_prompts_and_reassembles_split_utf8() {
        let data = Chunked(
            [
                b"Prompt: ".to_vec(),
                vec![0xf0, 0x9f],
                vec![0x8c, 0x8d, b'!'],
            ]
            .into(),
        );
        let mut output = Vec::new();
        assert!(!read_stream(data, 64, |text| output.push(text)).unwrap());
        assert_eq!(output, ["Prompt: ", "🌍!"]);
    }

    #[test]
    fn drops_cut_multibyte_character_and_continues_draining_past_cap() {
        let data = Chunked(
            [
                vec![b'x', 0xf0, 0x9f],
                vec![0x8c, 0x8d],
                b"discarded".to_vec(),
            ]
            .into(),
        );
        let mut output = Vec::new();
        assert!(read_stream(data, 3, |text| output.push(text)).unwrap());
        assert_eq!(output, ["x"]);
    }
}
