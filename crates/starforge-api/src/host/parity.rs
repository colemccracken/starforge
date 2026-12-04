//! Drive two independently constructed matches with the same credentials and monotonic time.
use super::http::App;
use axum::{
    Router,
    body::{Body, to_bytes},
    http::Request,
};
use serde_json::{Value, json};
use starforge_core::{config::Personality, frame::MatchMode};
use starforge_table::{Endpoint, Table};
use std::{sync::Arc, time::Duration};
use tokio::{
    sync::Mutex,
    time::{Instant, advance},
};
use tower::ServiceExt;

struct Pair {
    direct: Table,
    router: Router,
    now: u64,
}

impl Pair {
    async fn request(&mut self, endpoint: Endpoint, body: Value) -> Value {
        let (method, path) = match endpoint {
            Endpoint::Info => ("GET", "/match/info"),
            Endpoint::Join => ("POST", "/match/join"),
            Endpoint::Control => ("POST", "/match/control"),
            Endpoint::Call => ("POST", "/match/call"),
        };
        let bytes = if method == "GET" {
            vec![]
        } else {
            serde_json::to_vec(&body).unwrap()
        };
        self.direct.clock(self.now);
        let direct = self.direct.request(endpoint, &bytes, self.now);
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header("Content-Type", "application/json")
            .body(Body::from(bytes))
            .unwrap();
        let http = self.router.clone().oneshot(request).await.unwrap();
        assert_eq!(http.status().as_u16(), direct.status, "{path}");
        assert_eq!(
            &to_bytes(http.into_body(), usize::MAX).await.unwrap()[..],
            serde_json::to_vec(&direct.body).unwrap(),
            "{path} at {} ms",
            self.now
        );
        direct.body
    }

    async fn elapse(&mut self, ms: u64) {
        advance(Duration::from_millis(ms)).await;
        self.now += ms;
    }
}

#[tokio::test(start_paused = true)]
async fn http_and_direct_table_agree_from_lobby_to_finish() {
    use Endpoint::*;
    let new = || {
        Table::with_credentials(
            MatchMode::Skirmish,
            42,
            &[None, None, Some(Personality::Standard)],
            Some("parity".into()),
            |i| Ok(format!("{i:064x}")),
        )
        .unwrap()
    };
    let app = App {
        table: Arc::new(Mutex::new(new())),
        epoch: Instant::now(),
        web: None,
        lan: false,
    };
    let mut pair = Pair {
        direct: new(),
        router: app.router(),
        now: 0,
    };
    assert_eq!(pair.request(Info, Value::Null).await["state"], "lobby");
    pair.request(Join, json!({"name":"Ada","code":"wrong"}))
        .await;
    let mut tokens = vec![];
    for name in ["Ada", "Grace"] {
        tokens.push(
            pair.request(Join, json!({"name":name,"code":"parity"}))
                .await["token"]
                .as_str()
                .unwrap()
                .to_owned(),
        );
    }
    let host = &tokens[0];
    pair.request(Control, json!({"action":"start","token":tokens[1]}))
        .await;
    pair.request(Control, json!({"action":"start","token":host}))
        .await;
    for token in &tokens {
        let frame = pair
            .request(
                Call,
                json!({"token":token,"request":{"op":"frame","events_from":0}}),
            )
            .await;
        let bodies = frame["frame"]["bodies"].as_array().unwrap();
        let home = &bodies.iter().find(|b| b["is_home"] == true).unwrap()["id"];
        let moon = &bodies
            .iter()
            .find(|b| &b["orbit"]["parent"] == home)
            .unwrap()["id"];
        for op in ["preview", "command"] {
            let request = json!({"op":op, "command":{"type":"survey","target":moon}});
            let reply = pair
                .request(Call, json!({"token":token, "request":request}))
                .await;
            assert_eq!(reply["ok"], true);
        }
    }
    pair.elapse(10000).await;
    assert_eq!(
        pair.request(Control, json!({"action":"pause","token":host}))
            .await["info"]["tick"],
        3
    );
    pair.elapse(7000).await;
    pair.request(Control, json!({"action":"speed","speed":4,"token":host}))
        .await;
    pair.request(Control, json!({"action":"resume","token":host}))
        .await;
    for _ in 0..1600 {
        pair.elapse(750).await;
        if pair.request(Info, Value::Null).await["state"] == "finished" {
            break;
        }
    }
    for token in tokens {
        let f = pair
            .request(
                Call,
                json!({"token":token,"request":{"op":"frame","events_from":0}}),
            )
            .await;
        assert_eq!(f["info"]["state"], "finished");
        assert_eq!(f["frame"]["match"]["outcome"]["winner_id"], 3);
        pair.request(Join, json!({"name":"reload","token":token}))
            .await;
    }
    assert_eq!(
        pair.request(Join, json!({"name":"late","code":"parity"}))
            .await["code"],
        "finished"
    );
}
