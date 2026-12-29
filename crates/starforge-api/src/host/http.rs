use super::*;
use axum::{
    Json, Router,
    body::to_bytes,
    extract::{Request, State},
    http::{HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use std::{
    fs::File,
    io::Read,
    net::Ipv4Addr,
    path::{Component, Path},
    sync::Arc,
};
use tokio::{sync::Mutex, time::Instant};

use starforge_table::{BODY_LIMIT, Endpoint, TableReply};

struct Refusal(TableReply);
impl Refusal {
    fn new(status: StatusCode, code: &str, message: &str) -> Self {
        Self(TableReply::error(status.as_u16(), code, message))
    }
    fn bad(message: impl ToString) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "bad_request", &message.to_string())
    }
}
fn response(reply: TableReply) -> Response {
    (
        StatusCode::from_u16(reply.status).unwrap(),
        Json(reply.body),
    )
        .into_response()
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        response(self.0)
    }
}
pub(super) struct WebRoot {
    #[cfg(unix)]
    dir: File,
    #[cfg(not(unix))]
    path: PathBuf,
}
impl WebRoot {
    pub(super) fn open(path: &Path) -> std::io::Result<Self> {
        if !path.is_dir() {
            return Err(std::io::Error::other(
                "The web root must be an existing directory.",
            ));
        }
        Ok(Self {
            #[cfg(unix)]
            dir: File::open(path)?,
            #[cfg(not(unix))]
            path: path.canonicalize()?,
        })
    }
    fn read(&self, uri: &str) -> Result<Response, Refusal> {
        let missing = || {
            Refusal::new(
                StatusCode::NOT_FOUND,
                "not_found",
                "That static file is unavailable.",
            )
        };
        let path = percent_encoding::percent_decode_str(uri.strip_prefix('/').ok_or_else(missing)?)
            .decode_utf8()
            .map_err(|_| missing())?;
        let path = match path.as_ref() {
            "" | "tech-tree" | "tech-tree/" => "index.html",
            other => other,
        };
        if path.contains(['\\', '\0', ':', '%'])
            || path
                .split('/')
                .any(|s| s.is_empty() || s == "." || s == "..")
        {
            return Err(missing());
        }
        let path = Path::new(path);
        if !path.components().all(|c| matches!(c, Component::Normal(_))) {
            return Err(missing());
        }
        #[cfg(unix)]
        let mut file = {
            use rustix::fs::{Mode, OFlags, openat};
            // Anchor every open to an already opened directory. Reject symlinks, including in intermediate components.
            let mut dir = self.dir.try_clone().map_err(|_| missing())?;
            let mut components = path.iter().peekable();
            while let Some(name) = components.next() {
                let mut flags =
                    OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::NONBLOCK;
                if components.peek().is_some() {
                    flags |= OFlags::DIRECTORY;
                }
                dir = File::from(openat(&dir, name, flags, Mode::empty()).map_err(|_| missing())?);
            }
            dir
        };
        #[cfg(not(unix))]
        let mut file = {
            let resolved = self.path.join(path).canonicalize().map_err(|_| missing())?;
            if !resolved.starts_with(&self.path) {
                return Err(missing());
            }
            let file = File::open(resolved).map_err(|_| missing())?;
            #[cfg(windows)]
            if !opened_path(&file).is_some_and(|p| p.starts_with(&self.path)) {
                return Err(missing());
            }
            file
        };
        if !file.metadata().map_err(|_| missing())?.is_file() {
            return Err(missing());
        }
        let mime = match path.extension().and_then(|s| s.to_str()).unwrap_or("") {
            "html" => "text/html; charset=utf-8",
            "js" | "mjs" => "text/javascript; charset=utf-8",
            "css" => "text/css; charset=utf-8",
            "wasm" => "application/wasm",
            "woff" => "font/woff",
            "woff2" => "font/woff2",
            "svg" => "image/svg+xml",
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "mp4" => "video/mp4",
            "json" => "application/json",
            _ => "application/octet-stream",
        };
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).map_err(|_| missing())?;
        Ok((
            [
                (header::CONTENT_TYPE, mime),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            bytes,
        )
            .into_response())
    }
}

// Resolve the opened handle before reading it, even if a junction was replaced during open.
#[cfg(windows)]
fn opened_path(file: &File) -> Option<PathBuf> {
    use std::{
        ffi::OsString,
        os::windows::{ffi::OsStringExt, io::AsRawHandle},
    };
    use windows_sys::Win32::Storage::FileSystem::GetFinalPathNameByHandleW;
    let mut path = vec![0u16; 32768];
    // The File owns this handle for the entire call and the buffer holds path.len() UTF-16 units.
    let len = unsafe {
        GetFinalPathNameByHandleW(
            file.as_raw_handle(),
            path.as_mut_ptr(),
            path.len() as u32,
            0,
        )
    } as usize;
    (len > 0 && len < path.len()).then(|| PathBuf::from(OsString::from_wide(&path[..len])))
}

#[derive(Clone)]
pub(super) struct App {
    pub(super) table: Arc<Mutex<Table>>,
    pub(super) epoch: Instant,
    pub(super) web: Option<Arc<WebRoot>>,
    pub(super) lan: bool,
}
impl App {
    fn now(&self) -> u64 {
        self.epoch.elapsed().as_millis() as u64
    }
    // Discard time spent inside a slow simulation tick as well as pre-existing debt.
    fn sync_clock(&self, table: &mut Table) -> u64 {
        let start = self.now();
        table.clock(start);
        let end = self.now();
        table.discard_slow_tick(start, end);
        end
    }
    pub(super) fn router(&self) -> Router {
        Router::new().fallback(handler).with_state(self.clone())
    }
}
fn local_authority(authority: &str) -> bool {
    let Ok(a) = authority.parse::<axum::http::uri::Authority>() else {
        return false;
    };
    !authority.contains('@')
        && matches!(a.host(), "localhost" | "127.0.0.1")
        && a.port().is_none_or(|_| a.port_u16().is_some())
}

async fn handler(State(app): State<App>, req: Request) -> Response {
    let host = req
        .headers()
        .get(header::HOST)
        .and_then(|h| h.to_str().ok());
    if !app.lan && host.is_some_and(|h| !local_authority(h)) {
        return Refusal::new(
            StatusCode::FORBIDDEN,
            "bad_host",
            "Open the loopback address printed by the host.",
        )
        .into_response();
    }
    let origin = req.headers().get(header::ORIGIN).cloned();
    let mut cors = None;
    if let Some(origin) = origin {
        let authority = origin.to_str().ok().and_then(|o| o.strip_prefix("http://"));
        if authority.is_some_and(local_authority) && authority != host {
            cors = Some(origin);
        } else if authority.is_none() || authority != host {
            return Refusal::new(
                StatusCode::FORBIDDEN,
                "bad_origin",
                "This browser origin cannot access the match.",
            )
            .into_response();
        }
    }
    let mut response = route(app, req)
        .await
        .unwrap_or_else(IntoResponse::into_response);
    if let Some(origin) = cors {
        let h = response.headers_mut();
        h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        h.insert(
            header::ACCESS_CONTROL_ALLOW_METHODS,
            HeaderValue::from_static("GET, POST, OPTIONS"),
        );
        h.insert(
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            HeaderValue::from_static("Content-Type"),
        );
        h.insert(header::VARY, HeaderValue::from_static("Origin"));
    }
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}
async fn route(app: App, req: Request) -> Result<Response, Refusal> {
    let path = req.uri().path().to_owned();
    if !matches!(
        path.as_str(),
        "/match/info" | "/match/join" | "/match/control" | "/match/call"
    ) {
        if req.method() == Method::GET
            && !path.starts_with("/match/")
            && path != "/match"
            && let Some(root) = app.web
        {
            return tokio::task::spawn_blocking(move || root.read(&path))
                .await
                .map_err(Refusal::bad)?;
        }
        return Err(Refusal::new(
            StatusCode::NOT_FOUND,
            "unsupported",
            "No such match endpoint or static file.",
        ));
    }
    if req.method() == Method::OPTIONS {
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    if path == "/match/info" && req.method() == Method::GET {
        let mut table = app.table.lock().await;
        let now = app.sync_clock(&mut table);
        return Ok(response(table.request(Endpoint::Info, &[], now)));
    }
    if req.method() != Method::POST || path == "/match/info" {
        return Err(Refusal::new(
            StatusCode::METHOD_NOT_ALLOWED,
            "unsupported",
            "That HTTP method is unavailable here.",
        ));
    }
    if !req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .is_some_and(|s| {
            s.split(';')
                .next()
                .is_some_and(|v| v.trim().eq_ignore_ascii_case("application/json"))
        })
    {
        return Err(Refusal::new(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "bad_request",
            "Send an application/json request.",
        ));
    }
    let bytes = to_bytes(req.into_body(), BODY_LIMIT).await.map_err(|_| {
        Refusal::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "bad_request",
            "The request body exceeds the 16 KiB limit or could not be read.",
        )
    })?;
    // Tokio's FIFO lock orders complete requests and clock ticks. Validation and mutation share one turn.
    let mut table = app.table.lock().await;
    let now = app.sync_clock(&mut table);
    let endpoint = match path.as_str() {
        "/match/join" => Endpoint::Join,
        "/match/control" => Endpoint::Control,
        "/match/call" => Endpoint::Call,
        _ => unreachable!(),
    };
    Ok(response(table.request(endpoint, &bytes, now)))
}

fn lan_addresses() -> Vec<Ipv4Addr> {
    for (cmd, args) in [
        ("ifconfig", &["-a"][..]),
        ("ip", &["-o", "-4", "addr", "show"][..]),
    ] {
        let Ok(output) = std::process::Command::new(cmd).args(args).output() else {
            continue;
        };
        let mut ips: Vec<_> = String::from_utf8_lossy(&output.stdout)
            .split_whitespace()
            .collect::<Vec<_>>()
            .windows(2)
            .filter(|w| w[0] == "inet")
            .filter_map(|w| w[1].split('/').next()?.parse::<Ipv4Addr>().ok())
            .filter(|ip| !ip.is_loopback() && !ip.is_unspecified())
            .collect();
        ips.sort_unstable();
        ips.dedup();
        if !ips.is_empty() {
            return ips;
        }
    }
    Vec::new()
}

pub async fn serve(config: HostConfig) -> Result<(), Box<dyn std::error::Error>> {
    let table = Table::new(&config)?;
    let path = config.web.or_else(|| {
        Path::new("web/dist")
            .is_dir()
            .then(|| PathBuf::from("web/dist"))
    });
    let web = path
        .as_deref()
        .map(WebRoot::open)
        .transpose()?
        .map(Arc::new);
    let bind = if config.lan {
        Ipv4Addr::UNSPECIFIED
    } else {
        Ipv4Addr::LOCALHOST
    };
    let listener = tokio::net::TcpListener::bind((bind, config.port)).await?;
    let port = listener.local_addr()?.port();
    let mut block = format!("Starforge match\nOpen http://127.0.0.1:{port}/");
    if let Some(code) = &table.code {
        let ips = lan_addresses();
        if ips.is_empty() {
            block.push_str(&format!("\nShare http://<your-LAN-address>:{port}/"));
        }
        for ip in ips {
            block.push_str(&format!("\nShare http://{ip}:{port}/"));
        }
        block.push_str(&format!("\nJoin code {code}"));
    }
    if web.is_none() {
        block.push_str("\nStatic web app unavailable. Use --web to serve a build.");
    }
    println!("{block}\nStop with Ctrl-C");
    let app = App {
        table: Arc::new(Mutex::new(table)),
        web,
        epoch: Instant::now(),
        lan: config.lan,
    };
    let router = app.router();
    let clock = tokio::spawn(async move {
        let mut timer = tokio::time::interval(Duration::from_millis(25));
        timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            timer.tick().await;
            let mut table = app.table.lock().await;
            app.sync_clock(&mut table);
            if table.finished() {
                break;
            }
        }
    });
    let result = axum::serve(listener, router).await;
    clock.abort();
    Ok(result?)
}
