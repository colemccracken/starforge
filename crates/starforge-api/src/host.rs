//! One ephemeral browser match. All timing and credentials live outside the simulation.
mod http;
#[cfg(test)]
mod tests;

use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use starforge_content::{
    compile_scenario_bundle, configure_seats, parse_ruleset_document, parse_scenario_document,
};
use starforge_core::{
    GameSession, MatchSeed, PlayerId, SessionId, ValidationError, VictoryState,
    config::Personality,
    frame::{MatchMode, SeatCall},
};
use std::{path::PathBuf, time::Duration};
use subtle::ConstantTimeEq;

pub struct HostConfig {
    pub mode: MatchMode,
    pub seed: u64,
    pub humans: u8,
    pub bots: Vec<Personality>,
    pub lan: bool,
    pub port: u16,
    pub web: Option<PathBuf>,
}
pub use http::serve;
type Error = Box<dyn std::error::Error>;
type Reply = Result<Value, Refusal>;

#[derive(Debug)]
struct Refusal(StatusCode, std::borrow::Cow<'static, str>, String);
impl From<ValidationError> for Refusal {
    fn from(error: ValidationError) -> Self {
        Self(StatusCode::BAD_REQUEST, error.code.into(), error.message)
    }
}
impl Refusal {
    fn new(status: StatusCode, code: &'static str, message: &str) -> Self {
        Self(status, code.into(), message.into())
    }
    fn bad(message: impl ToString) -> Self {
        Self(
            StatusCode::BAD_REQUEST,
            "bad_request".into(),
            message.to_string(),
        )
    }
    fn state(message: &str) -> Self {
        Self::new(StatusCode::CONFLICT, "not_running", message)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Lobby,
    Running,
    Paused,
    Finished,
}

struct Seat {
    personality: Option<Personality>,
    name: Option<String>,
    token: String,
    last_seen: Option<u64>,
}
struct Table {
    mode: MatchMode,
    seed: u64,
    game: GameSession,
    seats: Vec<Seat>,
    code: Option<String>,
    phase: Phase,
    speed: u8,
    next_tick_ms: u64,
}

fn secret<const N: usize>() -> Result<String, Error> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|e| format!("Cannot generate match credentials: {e}"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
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

impl Table {
    fn new(config: &HostConfig) -> Result<Self, Error> {
        if !(2..=4).contains(&config.humans) || usize::from(config.humans) + config.bots.len() > 4 {
            return Err("Choose two to four human seats and at most four seats in total.".into());
        }
        if config.bots.iter().any(|b| {
            !matches!(
                b,
                Personality::Standard | Personality::Easy | Personality::Aggressor
            )
        }) {
            return Err("Hosted bots must be easy, standard or aggressor.".into());
        }
        let seats = std::iter::repeat_n(None, usize::from(config.humans))
            .chain(config.bots.iter().copied().map(Some))
            .map(|personality| {
                Ok(Seat {
                    personality,
                    token: secret::<32>()?,
                    name: None,
                    last_seen: None,
                })
            })
            .collect::<Result<Vec<_>, Error>>()?;
        Ok(Self {
            game: session(config.mode, config.seed, &seats)?,
            seats,
            seed: config.seed,
            mode: config.mode,
            code: config.lan.then(secret::<4>).transpose()?,
            phase: Phase::Lobby,
            speed: 1,
            next_tick_ms: 0,
        })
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
                    "connected": connected,
                    "host": i==0 && seat.name.is_some()
                })
            })
            .collect();
        json!({
            "protocol":1, "mode":self.mode, "seed":self.seed, "state":self.phase,
            "speed":self.speed, "tick":self.game.current_tick().0,
            "code_required":self.code.is_some(), "seats":seats
        })
    }
    fn authenticate(&mut self, token: &str, now: u64) -> Result<usize, Refusal> {
        let mut found = None;
        for (i, s) in self.seats.iter().enumerate() {
            if bool::from(s.token.as_bytes().ct_eq(token.as_bytes())) && s.name.is_some() {
                found = Some(i);
            }
        }
        let seat = found.ok_or_else(|| {
            Refusal::new(
                StatusCode::UNAUTHORIZED,
                "unauthorized",
                "Join with a valid seat token.",
            )
        })?;
        self.seats[seat].last_seen = Some(now);
        Ok(seat)
    }
    fn join(&mut self, req: Join, now: u64) -> Reply {
        let bad_code = || {
            Refusal::new(
                StatusCode::FORBIDDEN,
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
                return Err(Refusal::new(
                    StatusCode::CONFLICT,
                    "finished",
                    "This match has finished.",
                ));
            }
            let name: String = req.name.chars().filter(|c| !c.is_control()).collect();
            let name = name.trim();
            if name.is_empty() || name.chars().count() > 32 {
                return Err(Refusal::new(
                    StatusCode::BAD_REQUEST,
                    "bad_name",
                    "Choose a name between one and 32 characters.",
                ));
            }
            let i = self
                .seats
                .iter()
                .position(|s| s.personality.is_none() && s.name.is_none())
                .ok_or_else(|| {
                    Refusal::new(StatusCode::CONFLICT, "full", "All human seats are taken.")
                })?;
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
    fn clock(&mut self, now: u64) {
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
            self.next_tick_ms += self.slot();
        }
        if self.next_tick_ms <= now {
            self.next_tick_ms = now + self.slot();
        }
    }
    fn control(&mut self, req: Control, now: u64) -> Reply {
        if self.authenticate(&req.token, now)? != 0 {
            return Err(Refusal::new(
                StatusCode::FORBIDDEN,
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
                return Err(Refusal::new(
                    StatusCode::BAD_REQUEST,
                    "unsupported",
                    "Unknown match control.",
                ));
            }
        }
        self.next_tick_ms = now + self.slot();
        Ok(json!({"ok":true,"info":self.info(now)}))
    }
    fn call(&mut self, req: Call, now: u64) -> Reply {
        let seat = PlayerId(self.authenticate(&req.token, now)? as u8 + 1);
        let op = req
            .request
            .get("op")
            .and_then(Value::as_str)
            .ok_or_else(|| Refusal::bad("Supply a match operation."))?;
        if !matches!(op, "frame" | "preview" | "command") {
            return Err(Refusal::new(
                StatusCode::BAD_REQUEST,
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
