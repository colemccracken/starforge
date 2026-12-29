//! Protocol v1 match state. Callers supply credentials and monotonic milliseconds.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use starforge_content::{
    compile_scenario_bundle, configure_seats, parse_ruleset_document, parse_scenario_document,
};
use starforge_core::{
    GameSession, MatchSeed, PlayerId, SessionId, Snapshot, ValidationError, VictoryState,
    config::Personality,
    frame::{MatchMode, SeatCall},
};
use subtle::ConstantTimeEq;

pub type Error = Box<dyn std::error::Error>;
type Reply = Result<Value, Refusal>;

#[derive(Debug)]
struct Refusal(u16, std::borrow::Cow<'static, str>, String);
impl From<ValidationError> for Refusal {
    fn from(error: ValidationError) -> Self {
        Self(400, error.code.into(), error.message)
    }
}
impl Refusal {
    fn new(status: u16, code: &'static str, message: &str) -> Self {
        Self(status, code.into(), message.into())
    }
    fn bad(message: impl ToString) -> Self {
        Self(400, "bad_request".into(), message.to_string())
    }
    fn state(message: &str) -> Self {
        Self::new(409, "not_running", message)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Lobby,
    Running,
    Paused,
    Finished,
}

#[derive(Serialize, Deserialize)]
struct Seat {
    personality: Option<Personality>,
    name: Option<String>,
    token: String,
    last_seen: Option<u64>,
    forced_connected: Option<bool>,
}
#[derive(Serialize, Deserialize)]
pub struct Table {
    mode: MatchMode,
    seed: u64,
    #[serde(with = "session_snapshot")]
    pub game: GameSession,
    seats: Vec<Seat>,
    pub code: Option<String>,
    phase: Phase,
    speed: u8,
    next_tick_ms: u64,
}

fn session(mode: MatchMode, seed: u64, seats: &[Seat]) -> Result<GameSession, Error> {
    let (rules, scenario) = match mode {
        MatchMode::Skirmish => (
            include_str!("../../../content/ruleset.skirmish.yaml"),
            include_str!("../../../scenarios/skirmish.yaml"),
        ),
        MatchMode::Full => (
            include_str!("../../../content/ruleset.full.yaml"),
            include_str!("../../../scenarios/full.yaml"),
        ),
        MatchMode::Opening => return Err("Choose skirmish or full for a hosted match.".into()),
    };
    let mut rules = parse_ruleset_document(rules)?;
    let mut scenario = parse_scenario_document(scenario)?;
    configure_seats(
        &mut rules,
        &mut scenario,
        &seats.iter().map(|s| s.personality).collect::<Vec<_>>(),
    )?;
    rules.balance.skirmish.as_mut().unwrap().hosted = true;
    scenario.seed = MatchSeed(seed);
    let compiled = compile_scenario_bundle(&rules, &scenario)?;
    Ok(GameSession::new(
        SessionId(1),
        compiled.game_config,
        compiled.scenario_config,
    ))
}

#[derive(Clone, Copy, Debug)]
pub enum Endpoint {
    Info,
    Join,
    Control,
    Call,
}

pub const BODY_LIMIT: usize = 16 * 1024;

#[derive(Debug, Serialize)]
pub struct TableReply {
    pub status: u16,
    pub body: Value,
}

impl TableReply {
    pub fn error(status: u16, code: &str, message: &str) -> Self {
        Self {
            status,
            body: json!({"ok":false,"code":code,"message":message}),
        }
    }
}

impl Table {
    pub fn with_credentials(
        mode: MatchMode,
        seed: u64,
        lineup: &[Option<Personality>],
        code: Option<String>,
        mut token: impl FnMut(usize) -> Result<String, Error>,
    ) -> Result<Self, Error> {
        if !(2..=4).contains(&lineup.len())
            || lineup.iter().filter(|s| s.is_none()).count() < 2
            || lineup[0].is_some()
        {
            return Err("Choose two to four human seats and at most four seats in total.".into());
        }
        if lineup.iter().flatten().any(|p| {
            !matches!(
                p,
                Personality::Easy | Personality::Standard | Personality::Aggressor
            )
        }) {
            return Err("Hosted bots must be easy, standard or aggressor.".into());
        }
        let seats = lineup
            .iter()
            .enumerate()
            .map(|(i, &personality)| {
                Ok(Seat {
                    personality,
                    token: token(i)?,
                    name: None,
                    last_seen: None,
                    forced_connected: None,
                })
            })
            .collect::<Result<Vec<_>, Error>>()?;
        Ok(Self {
            game: session(mode, seed, &seats)?,
            seats,
            seed,
            mode,
            code,
            phase: Phase::Lobby,
            speed: 1,
            next_tick_ms: 0,
        })
    }

    /// Override the connection indicator for a browser fixture. None restores polling.
    pub fn dev_set_connected(
        &mut self,
        seat: usize,
        connected: Option<bool>,
    ) -> Result<(), ValidationError> {
        let entry = seat
            .checked_sub(1)
            .and_then(|i| self.seats.get_mut(i))
            .ok_or_else(|| ValidationError::new("unknown_seat", "Choose a seat at this table."))?;
        entry.forced_connected = connected;
        Ok(())
    }

    pub fn validate_snapshot(&self) -> Result<(), ValidationError> {
        let invalid =
            || ValidationError::new("invalid_snapshot", "Inconsistent hosted table snapshot.");
        let config = self
            .game
            .config()
            .balance
            .skirmish
            .as_ref()
            .filter(|c| c.hosted)
            .ok_or_else(invalid)?;
        let mode = if self.game.config().balance.is_full_match() {
            MatchMode::Full
        } else {
            MatchMode::Skirmish
        };
        if self.mode != mode
            || self.seed != self.game.scenario().seed.0
            || !(2..=4).contains(&self.seats.len())
            || self.seats[0].personality.is_some()
            || !matches!(self.speed, 1 | 2 | 4)
            || self.seats.len() != self.game.scenario().player_ids.len()
            || (self.phase == Phase::Finished)
                != (self.game.state().victory != VictoryState::Ongoing)
            || (self.phase == Phase::Lobby && self.game.current_tick().0 != 0)
        {
            return Err(invalid());
        }
        for (i, seat) in self.seats.iter().enumerate() {
            let id = PlayerId(i as u8 + 1);
            if self.game.scenario().player_ids[i] != id
                || config.personalities.get(&id) != seat.personality.as_ref()
                || config.bot_players.contains(&id) != seat.personality.is_some()
                || (seat.personality.is_some() && seat.name.is_some())
                || (self.phase != Phase::Lobby && seat.name.is_none() && seat.personality.is_none())
                || seat.token.is_empty()
                || self.seats[..i].iter().any(|s| s.token == seat.token)
            {
                return Err(invalid());
            }
        }
        Ok(())
    }

    /// Parse the endpoint body directly so serde's refusal text and field order match HTTP.
    pub fn request(&mut self, endpoint: Endpoint, body: &[u8], now: u64) -> TableReply {
        if body.len() > BODY_LIMIT && !matches!(endpoint, Endpoint::Info) {
            return TableReply::error(
                413,
                "bad_request",
                "The request body exceeds the 16 KiB limit or could not be read.",
            );
        }
        let reply = match endpoint {
            Endpoint::Info => Ok(self.info(now)),
            Endpoint::Join => serde_json::from_slice(body)
                .map_err(Refusal::bad)
                .and_then(|r| self.join(r, now)),
            Endpoint::Control => serde_json::from_slice(body)
                .map_err(Refusal::bad)
                .and_then(|r| self.control(r, now)),
            Endpoint::Call => serde_json::from_slice(body)
                .map_err(Refusal::bad)
                .and_then(|r| self.call(r, now)),
        };
        match reply {
            Ok(body) => TableReply { status: 200, body },
            Err(Refusal(status, code, message)) => TableReply::error(status, &code, &message),
        }
    }

    pub fn finished(&self) -> bool {
        self.phase == Phase::Finished
    }

    /// The host also discards wall time spent executing a slow simulation tick.
    pub fn discard_slow_tick(&mut self, start: u64, end: u64) {
        if self.phase == Phase::Running && end - start >= self.slot() {
            self.next_tick_ms = end.saturating_add(self.slot());
        }
    }

    fn info(&self, now: u64) -> Value {
        let seats: Vec<_> = self
            .seats
            .iter()
            .enumerate()
            .map(|(i, seat)| {
                let connected = seat.last_seen.is_some_and(|t| now.saturating_sub(t) < 6000);
                json!({
                    "seat": i+1,
                    "kind": if seat.personality.is_some() {"bot"} else {"human"},
                    "personality": seat.personality,
                    "name": seat.name,
                    "claimed": seat.name.is_some() || seat.personality.is_some(),
                    "connected": seat.forced_connected.unwrap_or(connected),
                    "host": i==0 && seat.name.is_some()
                })
            })
            .collect();
        let mut info = json!({
            "protocol":1, "mode":self.mode, "seed":self.seed, "state":self.phase,
            "system":starforge_core::system::SystemIdentity::new(self.seed),
            "speed":self.speed, "tick":self.game.current_tick().0,
            "code_required":self.code.is_some(), "seats":seats
        });
        if let Some(report) = &self.game.scenario().parity {
            if self.phase == Phase::Lobby {
                info["parity"] = json!(report);
            } else {
                // The in-game directory needs the lobby's geography, without its opening checks.
                let mut settings = json!(report.layout);
                settings["home_moons"] = json!(report.home_moons);
                if let Some(star) = report.star {
                    settings["star"] = json!(star);
                }
                info["system_settings"] = settings;
            }
            if let Some(star) = report.star {
                info["star_kind"] = json!(star.kind);
            }
        }
        info
    }
    fn authenticate(&mut self, token: &str, now: u64) -> Result<usize, Refusal> {
        let mut found = None;
        for (i, s) in self.seats.iter().enumerate() {
            if bool::from(s.token.as_bytes().ct_eq(token.as_bytes())) && s.name.is_some() {
                found = Some(i);
            }
        }
        let seat = found
            .ok_or_else(|| Refusal::new(401, "unauthorized", "Join with a valid seat token."))?;
        self.seats[seat].last_seen = Some(now);
        Ok(seat)
    }
    fn join(&mut self, req: Join, now: u64) -> Reply {
        let bad_code = || {
            Refusal::new(
                403,
                "bad_code",
                "The join code or reconnect token is incorrect.",
            )
        };
        let i = if let Some(token) = req.token {
            self.authenticate(&token, now).map_err(|_| bad_code())?
        } else {
            if self.code.as_ref().is_some_and(|c| {
                !bool::from(
                    c.as_bytes()
                        .ct_eq(req.code.as_deref().unwrap_or("").as_bytes()),
                )
            }) {
                return Err(bad_code());
            }
            if self.phase == Phase::Finished {
                return Err(Refusal::new(409, "finished", "This match has finished."));
            }
            let name: String = req.name.chars().filter(|c| !c.is_control()).collect();
            let name = name.trim();
            if name.is_empty() || name.chars().count() > 32 {
                return Err(Refusal::new(
                    400,
                    "bad_name",
                    "Choose a name between one and 32 characters.",
                ));
            }
            let i = self
                .seats
                .iter()
                .position(|s| s.personality.is_none() && s.name.is_none())
                .ok_or_else(|| Refusal::new(409, "full", "All human seats are taken."))?;
            let display = name.chars().take(24).collect::<String>();
            self.game
                .set_lobby_name(PlayerId(i as u8 + 1), display.trim_end().to_owned())?;
            self.seats[i].name = Some(name.into());
            self.seats[i].last_seen = Some(now);
            i
        };
        Ok(json!({"ok":true,"token":self.seats[i].token,"seat":i+1,"host":i==0}))
    }
    fn slot(&self) -> u64 {
        1000 / u64::from(self.speed)
    }
    pub fn clock(&mut self, now: u64) {
        if self.phase != Phase::Running {
            return;
        }
        for _ in 0..3 {
            if now < self.next_tick_ms {
                return;
            }
            self.game.advance_tick();
            if self.game.state().victory != VictoryState::Ongoing {
                self.phase = Phase::Finished;
                return;
            }
            self.next_tick_ms = self.next_tick_ms.saturating_add(self.slot());
        }
        if self.next_tick_ms <= now {
            self.next_tick_ms = now.saturating_add(self.slot());
        }
    }
    fn control(&mut self, req: Control, now: u64) -> Reply {
        if self.authenticate(&req.token, now)? != 0 {
            return Err(Refusal::new(
                403,
                "not_host",
                "Only the host seat can control the clock.",
            ));
        }
        match req.action.as_str() {
            "start" if self.phase == Phase::Lobby => {
                let vacant = self
                    .seats
                    .iter()
                    .enumerate()
                    .filter(|(_, s)| s.name.is_none() && s.personality.is_none())
                    .map(|(i, _)| PlayerId(i as u8 + 1))
                    .collect::<Vec<_>>();
                self.game
                    .fill_vacant_seats(&vacant)
                    .map_err(Refusal::from)?;
                for id in vacant {
                    self.seats[usize::from(id.0 - 1)].personality = Some(Personality::Standard);
                }
                self.phase = Phase::Running;
            }
            "pause" if self.phase == Phase::Running => self.phase = Phase::Paused,
            "resume" if self.phase == Phase::Paused => self.phase = Phase::Running,
            "speed" if self.phase != Phase::Finished => {
                self.speed = req
                    .speed
                    .filter(|s| matches!(s, 1 | 2 | 4))
                    .ok_or_else(|| Refusal::bad("Choose speed 1, 2 or 4."))?;
            }
            "start" | "pause" | "resume" | "speed" => {
                return Err(Refusal::state(
                    "That control is unavailable in the current match state.",
                ));
            }
            _ => {
                return Err(Refusal::new(400, "unsupported", "Unknown match control."));
            }
        }
        self.next_tick_ms = now.saturating_add(self.slot());
        Ok(json!({"ok":true,"info":self.info(now)}))
    }
    fn call(&mut self, mut req: Call, now: u64) -> Reply {
        let seat = PlayerId(self.authenticate(&req.token, now)? as u8 + 1);
        let op = req
            .request
            .get("op")
            .and_then(Value::as_str)
            .ok_or_else(|| Refusal::bad("Supply a match operation."))?;
        if !matches!(op, "frame" | "preview" | "command") {
            return Err(Refusal::new(
                400,
                "unsupported",
                "Hosted calls support frame, preview and command.",
            ));
        }
        if req
            .request
            .get("command")
            .and_then(Value::as_object)
            .is_some_and(|c| {
                ["seat", "player", "player_id", "you"]
                    .iter()
                    .any(|key| c.contains_key(*key))
            })
        {
            return Err(Refusal::bad("The token selects the issuing seat."));
        }
        // v1 accepts a 64-bit event cursor. Any index beyond the log yields an empty
        // suffix, including cursors beyond the browser's 32-bit address space.
        if op == "frame"
            && let Some(cursor) = req.request.get_mut("events_from")
            && cursor.as_u64().is_some_and(|i| usize::try_from(i).is_err())
        {
            *cursor = json!(usize::MAX);
        }
        let operation: SeatCall = serde_json::from_value(req.request).map_err(Refusal::bad)?;
        if matches!(operation, SeatCall::Command { .. }) && self.phase != Phase::Running {
            return Err(Refusal::state("Commands require a running match."));
        }
        let frame = matches!(operation, SeatCall::Frame { .. });
        let mut reply = operation.dispatch(&mut self.game, seat)?;
        if frame {
            reply["info"] = self.info(now);
        }
        Ok(reply)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Join {
    name: String,
    code: Option<String>,
    token: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Control {
    token: String,
    action: String,
    speed: Option<u8>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Call {
    token: String,
    request: Value,
}

mod session_snapshot {
    use super::*;
    use serde::{Deserializer, Serializer, de::Error};

    pub fn serialize<S: Serializer>(game: &GameSession, serializer: S) -> Result<S::Ok, S::Error> {
        // Reuse the engine snapshot codec, including its version handling, without
        // compiling another serializer for the entire simulation into the module.
        let json = game.snapshot_json().map_err(serde::ser::Error::custom)?;
        let raw =
            serde_json::value::RawValue::from_string(json).map_err(serde::ser::Error::custom)?;
        raw.serialize(serializer)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<GameSession, D::Error> {
        let raw = <&serde_json::value::RawValue>::deserialize(deserializer)?;
        let saved = Snapshot::from_json(raw.get()).map_err(D::Error::custom)?;
        if !saved.has_valid_orbital_layout()
            || !(2..=4).contains(&saved.scenario.player_ids.len())
            || !saved.state.players.iter().map(|p| p.player_id).eq(saved
                .scenario
                .player_ids
                .iter()
                .copied())
        {
            return Err(D::Error::custom("Invalid hosted game snapshot."));
        }
        Ok(GameSession::from_snapshot(saved))
    }
}
