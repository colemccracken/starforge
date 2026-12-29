use super::{
    http::{App, WebRoot},
    *,
};
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request, header},
};
use std::sync::Arc;
use tokio::{
    sync::Mutex,
    time::{Instant, advance},
};
use tower::ServiceExt;

fn app(humans: u8, bots: Vec<Personality>, lan: bool) -> App {
    let table = Table::new(&HostConfig {
        humans,
        bots,
        lan,
        mode: MatchMode::Skirmish,
        seed: 42,
        port: 0,
        web: None,
    })
    .unwrap();
    App {
        table: Arc::new(Mutex::new(table)),
        epoch: Instant::now(),
        web: None,
        lan,
    }
}
async fn request(router: &Router, path: &str, payload: Option<Value>) -> (StatusCode, Value) {
    let method = if payload.is_some() {
        Method::POST
    } else {
        Method::GET
    };
    let req = Request::builder()
        .method(method)
        .uri(path)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            payload.map(|v| v.to_string()).unwrap_or_default(),
        ))
        .unwrap();
    let res = router.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let v: Value =
        serde_json::from_slice(&to_bytes(res.into_body(), usize::MAX).await.unwrap()).unwrap();
    if !status.is_success() {
        assert_eq!(v["ok"], false);
        assert!(!v["message"].as_str().unwrap().is_empty());
        assert!(status.is_client_error());
    }
    (status, v)
}
async fn post(r: &Router, path: &str, v: Value) -> Value {
    request(r, path, Some(v)).await.1
}
async fn join(r: &Router, name: &str) -> String {
    post(r, "/match/join", json!({"name":name})).await["token"]
        .as_str()
        .unwrap()
        .into()
}
async fn call(r: &Router, token: &str, req: Value) -> Value {
    post(r, "/match/call", json!({"token":token,"request":req})).await
}
async fn frame(r: &Router, token: &str) -> Value {
    call(r, token, json!({"op":"frame","events_from":0})).await
}
async fn control(r: &Router, token: &str, action: &str) -> Value {
    post(r, "/match/control", json!({"token":token,"action":action})).await
}

#[tokio::test(start_paused = true)]
async fn lobby_claims_tokens_and_host_controls() {
    let a = app(3, vec![Personality::Easy], true);
    let code = a.table.lock().await.code.clone().unwrap();
    let r = a.router();
    let info = request(&r, "/match/info", None).await.1;
    assert_eq!(info["protocol"], 1);
    assert_eq!(info["code_required"], true);
    assert_eq!(info["seats"][3]["kind"], "bot");
    assert_eq!(
        post(&r, "/match/join", json!({"name":"X","code":"wrong"})).await["code"],
        "bad_code"
    );
    for name in ["\n".into(), "a".repeat(33)] {
        assert_eq!(
            post(&r, "/match/join", json!({"name":name,"code":code})).await["code"],
            "bad_name"
        );
    }
    let first = post(&r, "/match/join", json!({"name":"  Ho\nst  ","code":code})).await;
    let second = post(&r, "/match/join", json!({"name":"Guest","code":code})).await;
    assert_eq!(
        (first["seat"].as_u64(), first["host"].as_bool()),
        (Some(1), Some(true))
    );
    let host = first["token"].as_str().unwrap();
    let guest = second["token"].as_str().unwrap();
    assert_eq!(host.len(), 64);
    assert_ne!(host, guest);
    assert_eq!(
        post(
            &r,
            "/match/join",
            json!({"name":"Guest","token":"forged","code":code})
        )
        .await["code"],
        "bad_code"
    );
    assert_eq!(
        post(&r, "/match/join", json!({"name":"reload","token":host})).await,
        first
    );
    for action in ["start", "pause", "resume", "speed"] {
        assert_eq!(control(&r, guest, action).await["code"], "not_host");
    }
    let survey = json!({"op":"command","command":{"type":"survey","target":3}});
    assert_eq!(call(&r, host, survey.clone()).await["code"], "not_running");
    advance(Duration::from_secs(60)).await;
    let started = control(&r, host, "start").await;
    let info = &started["info"];
    assert_eq!(info["tick"], 0);
    assert_eq!(info["seats"][0]["name"], "Host");
    assert_eq!(info["seats"][2]["personality"], "standard");
    assert_eq!(info["seats"][1]["connected"], false);
    assert_eq!(
        post(&r, "/match/join", json!({"name":"Extra","code":code})).await["code"],
        "full"
    );
    assert_eq!(
        post(
            &r,
            "/match/control",
            json!({"token":host,"action":"speed","speed":3})
        )
        .await["code"],
        "bad_request"
    );
    assert_eq!(
        post(
            &r,
            "/match/control",
            json!({"token":host,"action":"speed","speed":4})
        )
        .await["info"]["speed"],
        4
    );
    advance(Duration::from_millis(249)).await;
    assert_eq!(frame(&r, guest).await["info"]["tick"], 0);
    advance(Duration::from_millis(1)).await;
    assert_eq!(control(&r, host, "pause").await["info"]["tick"], 1);
    assert_eq!(call(&r, guest, survey.clone()).await["code"], "not_running");
    advance(Duration::from_secs(30)).await;
    assert_eq!(control(&r, host, "resume").await["info"]["tick"], 1);
    advance(Duration::from_secs(30)).await;
    let info = frame(&r, guest).await["info"].clone();
    assert_eq!(info["tick"], 4);
    assert_eq!(info["seats"][0]["connected"], false);
    assert_eq!(info["seats"][1]["connected"], true);
    assert_eq!(control(&r, guest, "pause").await["code"], "not_host");
    assert_eq!(frame(&r, guest).await["info"]["tick"], 4);
}

#[tokio::test]
async fn joined_display_names_are_visible_in_the_lobby_to_every_seat() {
    let a = app(3, vec![Personality::Easy], false);
    {
        let mut table = a.table.lock().await;
        let mut s = table.game.snapshot();
        s.event_log.push(starforge_core::EventRecord {
            tick_id: starforge_core::TickId(0),
            player_id: Some(PlayerId(1)),
            kind: starforge_core::EventKind::CraftSighted {
                source: Some(PlayerId(2)),
                contact: 47,
                kind: starforge_core::TransitKind::Fleet,
                destination: 1,
                incoming: false,
            },
        });
        table.game = GameSession::from_snapshot(s);
    }
    let r = a.router();
    let first = join(&r, "  Jo\n安  ").await;
    let before = frame(&r, &first).await;
    assert_eq!(before["frame"]["players"][0]["name"], "Jo安");
    assert_eq!(before["frame"]["players"][1]["name"], "Sovereign 2");
    let sighting = |f: &Value| {
        f["frame"]["events"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["kind"] == "rival_fleet_sighted")
            .unwrap()["text"]
            .clone()
    };
    assert_eq!(sighting(&before), "Sovereign 2's fleet sighted.");
    let long = "界".repeat(26);
    let second = join(&r, &long).await;
    assert_eq!(
        sighting(&frame(&r, &first).await),
        format!("{}'s fleet sighted.", "界".repeat(24))
    );
    for token in [&first, &second] {
        let f = frame(&r, token).await;
        let players = &f["frame"]["players"];
        assert_eq!(players[0]["name"], "Jo安");
        assert_eq!(players[1]["name"], "界".repeat(24));
        assert_eq!(players[2]["name"], "Sovereign 3");
        assert_eq!(players[3]["name"], "Sovereign 4");
        assert_eq!(f["info"]["seats"][1]["name"], long);
    }
}

#[tokio::test(start_paused = true)]
async fn hosted_guest_can_run_and_cancel_parallel_research() {
    let a = app(2, vec![], false);
    {
        let mut table = a.table.lock().await;
        let mut snap = table.game.snapshot();
        snap.state.players[1].model_tier = 2;
        snap.state.players[1].treasury = starforge_core::ResourceStockpiles {
            common_materials: 1000,
            rare_materials: 1000,
            volatiles: 1000,
        };
        let home = snap
            .state
            .locations
            .iter_mut()
            .find(|b| b.controller == Some(PlayerId(2)))
            .unwrap();
        for infra in &mut home.infrastructure {
            if matches!(
                infra.kind,
                starforge_core::InfrastructureKind::EnergyProducer
                    | starforge_core::InfrastructureKind::Datacenter
            ) {
                infra.tier = 4;
            }
        }
        table.game = GameSession::from_snapshot(snap);
    }
    let r = a.router();
    let host = join(&r, "Host").await;
    let guest = join(&r, "Guest").await;
    control(&r, &host, "start").await;
    for track in ["defense", "inference"] {
        let start = json!({"op":"command","command":{"type":"start_research","track":track}});
        assert_eq!(call(&r, &guest, start).await["ok"], true);
    }
    advance(Duration::from_secs(1)).await;
    let state = frame(&r, &guest).await;
    let research = &state["frame"]["research"];
    let projects = research["projects"].as_array().unwrap();
    assert_eq!(projects.len(), 2);
    assert!(projects.iter().all(|p| p["progress_ticks"] == 1));
    assert_eq!(research["active"], projects[0]);
    assert_eq!(
        frame(&r, &host).await["frame"]["research"]["projects"],
        json!([])
    );
    let another = json!({"op":"command","command":{
        "type":"start_research","track":"defense","technology":"home_watch"
    }});
    assert_eq!(call(&r, &guest, another).await["ok"], true);
    let mut cancel = json!({"op":"command","command":{"type":"cancel_research"}});
    assert_eq!(
        call(&r, &guest, cancel.clone()).await["code"],
        "research_track_required"
    );
    cancel["command"]["track"] = "defense".into();
    assert_eq!(
        call(&r, &guest, cancel.clone()).await["code"],
        "research_technology_required"
    );
    let mut targeted = cancel.clone();
    targeted["command"]["technology"] = projects[1]["technology"].clone();
    assert_eq!(
        call(&r, &guest, targeted.clone()).await["code"],
        "no_active_project"
    );
    targeted["command"]["technology"] = "home_watch".into();
    assert_eq!(call(&r, &guest, targeted).await["ok"], true);
    assert_eq!(
        frame(&r, &guest).await["frame"]["research"]["projects"],
        research["projects"]
    );
    // Only one project remains in Defense, so the legacy selector is precise again.
    assert_eq!(call(&r, &guest, cancel).await["ok"], true);
    assert_eq!(
        frame(&r, &guest).await["frame"]["research"]["active"],
        projects[1]
    );
}

#[tokio::test(start_paused = true)]
async fn private_commands_frames_previews_and_races() {
    let a = app(2, vec![], false);
    let r = a.router();
    let one = join(&r, "One").await;
    let two = join(&r, "Two").await;
    assert_eq!(
        post(&r, "/match/join", json!({"name":"Extra"})).await["code"],
        "full"
    );
    control(&r, &one, "start").await;
    let initial = frame(&r, &two).await;
    assert_eq!(initial["frame"]["rival"]["worlds"], 0);
    let req = json!({"op":"command","command":{"type":"survey","target":3}});
    let (first, second) = tokio::join!(call(&r, &one, req.clone()), call(&r, &one, req));
    assert_eq!(first["ok"], true);
    assert_eq!(second["code"], "already_in_flight");
    let private = frame(&r, &one).await;
    assert_eq!(private["frame"]["you"], 1);
    let theirs = frame(&r, &two).await;
    assert_eq!(theirs, initial);
    assert_eq!(theirs["frame"]["bodies"][0]["defence"], Value::Null);
    assert_eq!(theirs["frame"]["bodies"][0]["infrastructure"], Value::Null);
    assert_eq!(private["frame"]["transits"].as_array().unwrap().len(), 1);
    let preview =
        json!({"op":"preview","command":{"type":"upgrade","body":1,"infra":"datacenter"}});
    let before = call(&r, &two, preview.clone()).await;
    assert_eq!(before["preview"]["enabled"], false);
    assert_ne!(
        call(&r, &one, preview).await["preview"]["ticks"],
        Value::Null
    );
    assert_eq!(before["preview"]["ticks"], Value::Null);
    let steal = json!({"op":"command","command":{"type":"upgrade","body":1,"infra":"datacenter","player":1}});
    assert_eq!(call(&r, &two, steal).await["code"], "bad_request");
    let spoof = json!({"op":"command","command":{"type":"survey","target":3,"seat":1}});
    assert_eq!(call(&r, &two, spoof).await["code"], "bad_request");
    assert_eq!(frame(&r, &two).await, initial);
    let cursor = private["frame"]["next_event_index"].as_u64().unwrap();
    assert_eq!(
        call(&r, &one, json!({"op":"frame","events_from":cursor})).await["frame"]["events"],
        json!([])
    );
    for op in [
        "new_game",
        "step",
        "save",
        "load",
        "join",
        "control",
        "status",
        "future_op",
    ] {
        assert_eq!(
            call(&r, &one, json!({"op":op})).await["code"],
            "unsupported"
        );
    }
    for req in [
        json!(null),
        json!({}),
        json!({"op":"command"}),
        json!({"op":"frame","events_from":0,"seat":2}),
    ] {
        assert_eq!(call(&r, &one, req).await["code"], "bad_request");
    }
    assert_eq!(frame(&r, "invalid").await["code"], "unauthorized");
}

#[tokio::test(start_paused = true)]
async fn clock_drives_bot_and_both_human_seats_to_a_table_result() {
    let a = app(2, vec![Personality::Standard], false);
    let r = a.router();
    let host = join(&r, "Host").await;
    let guest = join(&r, "Guest").await;
    control(&r, &host, "start").await;
    for (token, seat) in [(&host, 1), (&guest, 2)] {
        let f = frame(&r, token).await;
        let bodies = f["frame"]["bodies"].as_array().unwrap();
        let home = bodies.iter().find(|b| b["owner_id"] == seat).unwrap()["id"]
            .as_u64()
            .unwrap();
        let moon = bodies
            .iter()
            .find(|b| b["orbit"]["parent"] == home)
            .unwrap()["id"]
            .as_u64()
            .unwrap();
        assert_eq!(
            call(
                &r,
                token,
                json!({"op":"command","command":{"type":"survey","target":moon}})
            )
            .await["ok"],
            true
        );
    }
    // Exercise a mid-table elimination cheaply. The two human commands and all subsequent ticks go through the router.
    {
        let mut t = a.table.lock().await;
        let mut snap = t.game.snapshot();
        let site = snap
            .state
            .locations
            .iter_mut()
            .find(|l| l.controller == Some(starforge_core::PlayerId(2)))
            .unwrap();
        site.military.siege = Some(starforge_core::war::Siege {
            landing_deferred: false,
            attacker: starforge_core::PlayerId(1),
            forces: starforge_core::war::Forces {
                ships: 1,
                troops: 1,
            },
            hold_ticks: Some(1),
            capture_at: Some(snap.state.tick_id),
        });
        t.game = GameSession::from_snapshot(snap);
    }
    advance(Duration::from_secs(1)).await;
    let lost = frame(&r, &guest).await;
    assert_eq!(lost["info"]["state"], "running");
    assert_eq!(lost["frame"]["match"]["outcome"]["winner"], "rival");
    assert_eq!(lost["frame"]["match"]["outcome"]["worlds"][1]["worlds"], 0);
    assert_eq!(
        call(
            &r,
            &guest,
            json!({"op":"command","command":{"type":"start_training"}})
        )
        .await["code"],
        "player_defeated"
    );
    for token in [&host, &guest] {
        let f = frame(&r, token).await;
        assert!(
            f["frame"]["events"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e["kind"] == "player_defeated" && e["text"] == "Guest was defeated.")
        );
    }
    let mut finished = false;
    for _ in 0..1600 {
        advance(Duration::from_secs(3)).await;
        if request(&r, "/match/info", None).await.1["state"] == "finished" {
            finished = true;
            break;
        }
    }
    assert!(finished);
    for token in [&host, &guest] {
        let f = frame(&r, token).await;
        assert_eq!(f["frame"]["match"]["outcome"]["winner_id"], 3);
        let tick = f["info"]["tick"].clone();
        advance(Duration::from_secs(100)).await;
        assert_eq!(frame(&r, token).await["info"]["tick"], tick);
        assert_eq!(
            post(&r, "/match/join", json!({"name":"reload","token":token})).await["ok"],
            true
        );
    }
    assert_eq!(
        post(&r, "/match/join", json!({"name":"Late"})).await["code"],
        "finished"
    );
}

#[tokio::test]
async fn static_root_transport_errors_and_local_cors() {
    let dir = tempfile::tempdir().unwrap();
    let mut a = app(2, vec![], false);
    let web = dir.path().join("web");
    std::fs::create_dir(&web).unwrap();
    let outside = dir.path().join("secret");
    std::fs::write(&outside, "private").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&outside, web.join("escape")).unwrap();
    a.web = Some(Arc::new(WebRoot::open(&web).unwrap()));
    let r = a.router();
    for (name, mime) in [
        ("index.html", "text/html"),
        ("a.js", "text/javascript"),
        ("a.css", "text/css"),
        ("a.wasm", "application/wasm"),
        ("a.woff", "font/woff"),
        ("a.woff2", "font/woff2"),
        ("a.svg", "image/svg+xml"),
        ("a.png", "image/png"),
        ("a.jpg", "image/jpeg"),
        ("a.mp4", "video/mp4"),
        ("a.json", "application/json"),
    ] {
        std::fs::write(web.join(name), "asset").unwrap();
        let uri = if name == "index.html" {
            "/".into()
        } else {
            format!("/{name}")
        };
        let res = r
            .clone()
            .oneshot(Request::get(uri).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), 200);
        assert!(
            res.headers()[header::CONTENT_TYPE]
                .to_str()
                .unwrap()
                .starts_with(mime)
        );
        assert_eq!(&to_bytes(res.into_body(), 99).await.unwrap()[..], b"asset");
    }
    for path in ["/tech-tree", "/tech-tree/?view=upgrades&layout=cards"] {
        let res = r
            .clone()
            .oneshot(Request::get(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), 200);
        assert_eq!(&to_bytes(res.into_body(), 99).await.unwrap()[..], b"asset");
    }
    for path in [
        "/tech-tree/unknown",
        "/../secret",
        "/%2e%2e%2fsecret",
        "/%252e%252e/secret",
        "/%2e%2e%5csecret",
        "/escape",
        "//etc/passwd",
        "/match/save",
    ] {
        assert_eq!(request(&r, path, None).await.0, 404);
    }
    for (origin, allow) in [
        ("http://localhost:5174", true),
        ("http://127.0.0.1:1", true),
        ("http://localhost.evil", false),
        ("http://localhost:5174@evil.org", false),
        ("https://localhost:5174", false),
        ("null", false),
    ] {
        let req = Request::builder()
            .uri("/match/join")
            .method(Method::OPTIONS)
            .header(header::ORIGIN, origin)
            .body(Body::empty())
            .unwrap();
        let res = r.clone().oneshot(req).await.unwrap();
        assert_eq!(res.status().is_success(), allow);
        assert_eq!(
            res.headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .is_some(),
            allow
        );
    }
    let huge = json!({"name":"a".repeat(16384)});
    assert_eq!(request(&r, "/match/join", Some(huge)).await.0, 413);
    assert_eq!(request(&r, "/match/call", None).await.0, 405);
}

#[tokio::test(start_paused = true)]
async fn unmodified_three_seat_full_match_runs_from_lobby_to_victory() {
    let table = Table::new(&HostConfig {
        mode: MatchMode::Full,
        seed: 42,
        humans: 2,
        bots: vec![Personality::Standard],
        port: 0,
        lan: false,
        web: None,
    })
    .unwrap();
    let a = App {
        table: Arc::new(Mutex::new(table)),
        epoch: Instant::now(),
        web: None,
        lan: false,
    };
    let r = a.router();
    let first = join(&r, "One").await;
    let second = join(&r, "Two").await;
    control(&r, &first, "start").await;
    let mut moons = Vec::new();
    for token in [&first, &second] {
        let f = frame(&r, token).await;
        let bodies = f["frame"]["bodies"].as_array().unwrap();
        let home = bodies.iter().find(|b| b["owner"] == "you").unwrap()["id"].clone();
        let moon = bodies
            .iter()
            .find(|b| b["orbit"]["parent"] == home)
            .unwrap()["id"]
            .clone();
        assert_eq!(
            call(
                &r,
                token,
                json!({"op":"command","command":{"type":"survey","target":moon}})
            )
            .await["ok"],
            true
        );
        moons.push(moon);
    }
    for _ in 0..10 {
        advance(Duration::from_secs(3)).await;
        request(&r, "/match/info", None).await;
    }
    for (token, moon) in [&first, &second].into_iter().zip(moons) {
        assert_eq!(
            call(
                &r,
                token,
                json!({"op":"command","command":{"type":"claim","target":moon}})
            )
            .await["ok"],
            true
        );
    }
    for _ in 0..1600 {
        advance(Duration::from_secs(3)).await;
        if request(&r, "/match/info", None).await.1["state"] == "finished" {
            break;
        }
    }
    for token in [&first, &second] {
        let f = frame(&r, token).await;
        assert_eq!(f["info"]["state"], "finished");
        assert_eq!(f["frame"]["match"]["outcome"]["winner_id"], 3);
        assert_eq!(f["frame"]["model"]["tier"], 1);
        println!(
            "Unmodified full table outcome {}",
            f["frame"]["match"]["outcome"]
        );
    }
}

#[tokio::test(start_paused = true)]
async fn hidden_enemy_armament_resources_and_claim_do_not_change_polls_or_quotes() {
    let a = app(2, vec![], false);
    let r = a.router();
    let one = join(&r, "One").await;
    let _two = join(&r, "Two").await;
    control(&r, &one, "start").await;
    let req = json!({"op":"preview","command":{"type":"send_fleet","origin":1,"target":2,"ships":5,"troops":3}});
    let f = frame(&r, &one).await;
    let q = call(&r, &one, req.clone()).await;
    assert_eq!(q["preview"]["forecast"]["orbit"]["defence_known"], false);
    {
        let mut table = a.table.lock().await;
        let mut s = table.game.snapshot();
        s.state.locations[1].military.forces.ships = 37;
        s.state.players[1].treasury.common_materials = 40000;
        s.state.locations[4].controller = Some(PlayerId(2));
        s.state.locations[4].territory = starforge_core::TerritoryState::Owned;
        table.game = GameSession::from_snapshot(s);
    }
    assert_eq!(frame(&r, &one).await, f);
    assert_eq!(call(&r, &one, req).await, q);
}
