//! Bounded, single-flight DAP. Events can precede any response.
use super::*;
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{Shutdown, TcpStream},
    sync::mpsc::{self, Receiver},
    thread,
};

pub(super) fn frame(reader: &mut impl BufRead) -> Option<Value> {
    let mut length = None;
    let mut remaining = 4096;
    loop {
        let mut line = String::new();
        let n = reader.by_ref().take(remaining).read_line(&mut line).ok()?;
        if n == 0 || !line.ends_with("\r\n") {
            return None;
        }
        remaining -= n as u64;
        if line == "\r\n" {
            break;
        }
        let (name, value) = line.split_once(':')?;
        if name.eq_ignore_ascii_case("Content-Length") {
            if length.is_some() {
                return None;
            }
            length = Some(value.trim().parse::<usize>().ok()?);
        }
    }
    let mut body = vec![0; length.filter(|n| (1..=1048576).contains(n))?];
    reader.read_exact(&mut body).ok()?;
    serde_json::from_slice(&body).ok()
}

pub(super) struct Wire {
    socket: TcpStream,
    incoming: Receiver<Value>,
    seq: u64,
}

impl Drop for Wire {
    fn drop(&mut self) {
        let _ = self.socket.shutdown(Shutdown::Both);
    }
}
impl Wire {
    pub(super) fn shutdown(&self) {
        let _ = self.socket.shutdown(Shutdown::Both);
    }
    pub(super) fn new(socket: TcpStream) -> Result<Self> {
        socket
            .set_write_timeout(Some(Duration::from_millis(500)))
            .map_err(|_| "socket_error")?;
        let read_socket = socket.try_clone().map_err(|_| "socket_error")?;
        // A lpccp child must never keep the DAP connection alive after this process dies.
        #[cfg(windows)]
        for stream in [&socket, &read_socket] {
            use std::os::windows::io::AsRawSocket;
            use windows_sys::Win32::Foundation::{HANDLE_FLAG_INHERIT, SetHandleInformation};
            // SAFETY: both sockets are live and owned here. Only the inherit flag is changed.
            if unsafe { SetHandleInformation(stream.as_raw_socket() as _, HANDLE_FLAG_INHERIT, 0) }
                == 0
            {
                return Err("socket_error");
            }
        }
        let mut reader = BufReader::new(read_socket);
        let (tx, incoming) = mpsc::sync_channel(32);
        thread::Builder::new()
            .name("dap-reader".into())
            .spawn(move || {
                while let Some(msg) = frame(&mut reader) {
                    if tx.send(msg).is_err() {
                        break;
                    }
                }
            })
            .map_err(|_| "socket_error")?;
        Ok(Self {
            socket,
            incoming,
            seq: 0,
        })
    }
    pub(super) fn send(&mut self, cmd: &str, args: Value) -> Result<()> {
        self.seq += 1;
        let data =
            json!({"type":"request","seq":self.seq,"command":cmd,"arguments":args}).to_string();
        write!(
            self.socket,
            "Content-Length: {}\r\n\r\n{}",
            data.len(),
            data
        )
        .map_err(|_| "dap_disconnected")
    }
    pub(super) fn receive(&self, timeout: Duration) -> Result<Option<Value>> {
        match self.incoming.recv_timeout(timeout) {
            Ok(v)
                if v["type"] == "event"
                    || (v["type"] == "response" && v["request_seq"] == self.seq) =>
            {
                Ok(Some(v))
            }
            Ok(_) => Err("dap_protocol_error"),
            Err(mpsc::RecvTimeoutError::Timeout) => Ok(None),
            Err(_) => Err("dap_disconnected"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn correlate_events_and_reject_another_requests_reply() {
        let server = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let socket = TcpStream::connect(server.local_addr().unwrap()).unwrap();
        let (mut peer, _) = server.accept().unwrap();
        let mut client = Wire::new(socket).unwrap();
        client.send("threads", json!({})).unwrap();
        assert_eq!(frame(&mut BufReader::new(&peer)).unwrap()["seq"], 1);
        for v in [
            json!({"type":"event","event":"stopped"}),
            json!({"type":"response","request_seq":2}),
        ] {
            let body = v.to_string();
            write!(peer, "Content-Length: {}\r\n\r\n{}", body.len(), body).unwrap();
        }
        let timeout = Duration::from_secs(2);
        assert_eq!(
            client.receive(timeout).unwrap().unwrap()["event"],
            "stopped"
        );
        assert_eq!(client.receive(timeout), Err("dap_protocol_error"));
        drop(peer);
        assert_eq!(client.receive(timeout), Err("dap_disconnected"));
    }
    #[test]
    fn length_is_utf8_bytes_and_frames_are_bounded() {
        let data = json!({"event":"中文"}).to_string();
        let raw = format!("Content-Length: {}\r\n\r\n{}", data.len(), data).repeat(2);
        let mut input = raw.as_bytes();
        for _ in 0..2 {
            assert_eq!(frame(&mut input).unwrap()["event"], "中文");
        }
        for invalid in [
            "Content-Length: 1048577\r\n\r\n",
            "Content-Length: 2\r\nContent-Length: 2\r\n\r\n{}",
            "Content-Length: 5\r\n\r\n{}",
        ] {
            assert!(frame(&mut invalid.as_bytes()).is_none());
        }
    }
}
