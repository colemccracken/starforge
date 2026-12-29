mod table;
pub use table::BrowserModule;

use serde::Deserialize;
use serde_json::{Value, json};
use starforge_content::{compile_scenario_bundle, parse_ruleset_document, parse_scenario_document};
use starforge_core::{
    GameSession, MatchSeed, PlayerId, SessionId, ValidationError,
    frame::{Command, MatchMode, SeatCall},
    system::{SystemIdentity, parse_seed},
};

const MAX_RIVALS: usize = 3;
const PLAYER: PlayerId = PlayerId(1);
const RULESET: &str = include_str!("../../../content/ruleset.opening.yaml");
const SCENARIO: &str = include_str!("../../../scenarios/opening.yaml");

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum Request {
    ResolveSeed {
        input: String,
    },
    Rules {
        mode: MatchMode,
    },
    ForecastBattle {
        mode: MatchMode,
        attacker: starforge_core::session::guide::Combatant,
        world: starforge_core::session::guide::BattleWorld,
    },
    ForecastStrike {
        mode: MatchMode,
        #[serde(default)]
        payload_fabrication: bool,
        #[serde(flatten)]
        salvo: starforge_core::escalation::Salvo,
        world: starforge_core::session::guide::StrikeWorld,
    },
    NewGame {
        #[serde(deserialize_with = "starforge_core::system::deserialize_seed")]
        seed: u64,
        #[serde(default)]
        rival: starforge_core::config::Personality,
        rivals: Option<Vec<starforge_core::config::Personality>>,
        #[serde(default)]
        mode: MatchMode,
    },
    Load {
        snapshot: String,
    },
    Save,
    Step {
        ticks: u32,
    },
    Frame {
        events_from: usize,
    },
    Preview {
        command: Command,
    },
    Command {
        command: Command,
    },
}

#[cfg(test)]
fn new_game(seed: u64, mode: MatchMode) -> Result<GameSession, ValidationError> {
    new_game_with_rival(seed, mode, Default::default())
}
#[cfg(test)]
fn new_game_with_rival(
    seed: u64,
    mode: MatchMode,
    rival: starforge_core::config::Personality,
) -> Result<GameSession, ValidationError> {
    new_game_with_rivals(seed, mode, &[rival])
}
fn new_game_with_rivals(
    seed: u64,
    mode: MatchMode,
    rivals: &[starforge_core::config::Personality],
) -> Result<GameSession, ValidationError> {
    use starforge_core::config::Personality::*;
    if rivals.len() > MAX_RIVALS
        || rivals
            .iter()
            .any(|r| !matches!(r, Easy | Standard | Aggressor))
    {
        return Err(ValidationError::new(
            "invalid_rival",
            "Choose easy, standard or aggressor.",
        ));
    }
    let (rules, scenario) = match mode {
        MatchMode::Opening => (RULESET, SCENARIO),
        MatchMode::Full => (
            include_str!("../../../content/ruleset.full.yaml"),
            include_str!("../../../scenarios/full.yaml"),
        ),
        MatchMode::Skirmish => (
            include_str!("../../../content/ruleset.skirmish.yaml"),
            include_str!("../../../scenarios/skirmish.yaml"),
        ),
    };
    let mut rules = parse_ruleset_document(rules)
        .map_err(|e| ValidationError::new("invalid_content", e.to_string()))?;
    let mut scenario = parse_scenario_document(scenario)
        .map_err(|e| ValidationError::new("invalid_content", e.to_string()))?;
    if mode != MatchMode::Opening {
        starforge_content::configure_rivals(&mut rules, &mut scenario, rivals)
            .map_err(|e| ValidationError::new("invalid_rival", e.to_string()))?;
    }
    scenario.seed = MatchSeed(seed);
    let compiled = compile_scenario_bundle(&rules, &scenario)
        .map_err(|e| ValidationError::new("invalid_content", e.to_string()))?;
    Ok(GameSession::new(
        SessionId(1),
        compiled.game_config,
        compiled.scenario_config,
    ))
}

/// Native dispatcher. Failed requests leave the current match available.
#[derive(Default)]
pub struct Simulator {
    session: Option<GameSession>,
}
impl Simulator {
    pub fn dispatch(&mut self, input: &[u8]) -> Value {
        self.dispatch_for(PLAYER, input)
    }

    /// The host supplies the viewing seat. Offline browser games use seat one.
    pub fn dispatch_for(&mut self, seat: PlayerId, input: &[u8]) -> Value {
        let result = serde_json::from_slice(input)
            .map_err(|e| {
                let raw = serde_json::from_slice::<Value>(input).ok();
                let op = raw.as_ref().and_then(|v| v["op"].as_str());
                let message = match op {
                    Some("forecast_battle") => "Choose a supported mode, whole nonnegative force and level counts, and a stance for each side.".into(),
                    Some("forecast_strike") => "Choose a supported mode, whole nonnegative counts, a blockade status and a strike yield.".into(),
                    Some("rules") => "Choose opening, skirmish or full mode.".into(),
                    _ => e.to_string(),
                };
                ValidationError::new("invalid_request", message)
            })
            .and_then(|request| self.handle(seat, request));
        result.unwrap_or_else(|e| json!({"ok":false,"code":e.code,"message":e.message}))
    }
    fn game(&mut self) -> Result<&mut GameSession, ValidationError> {
        self.session
            .as_mut()
            .ok_or_else(|| ValidationError::new("no_game", "Start or load a game first"))
    }

    fn replace_game(&mut self, game: GameSession) -> Value {
        let mut response = json!({"ok":true, "system":SystemIdentity::new(game.scenario().seed.0)});
        if let Some(report) = &game.scenario().parity {
            response["parity"] = json!(report);
        }
        self.session = Some(game);
        response
    }

    fn handle(&mut self, seat: PlayerId, request: Request) -> Result<Value, ValidationError> {
        let standalone = |mode| new_game_with_rivals(0, mode, &[Default::default(); MAX_RIVALS]);
        match request {
            Request::ResolveSeed { input } => {
                let seed = parse_seed(&input)
                    .map_err(|message| ValidationError::new("invalid_seed", message))?;
                Ok(json!({"ok":true, "system":SystemIdentity::new(seed)}))
            }
            Request::Rules { mode } => {
                Ok(json!({"ok":true,"rules":standalone(mode)?.guide_rules(mode)}))
            }
            Request::ForecastBattle {
                mode,
                attacker,
                world,
            } => {
                Ok(json!({"ok":true,"forecast":standalone(mode)?.forecast_battle(attacker,world)?}))
            }
            Request::ForecastStrike {
                mode,
                salvo,
                world,
                payload_fabrication,
            } => Ok(
                json!({"ok":true,"forecast":standalone(mode)?.forecast_strike(salvo,world,payload_fabrication)?}),
            ),
            Request::Preview { command } => {
                SeatCall::Preview { command }.dispatch(self.game()?, seat)
            }
            Request::NewGame {
                seed,
                mode,
                rival,
                rivals,
            } => {
                if mode == MatchMode::Opening && rivals.is_some() {
                    return Err(ValidationError::new(
                        "invalid_rival",
                        "The opening has no opponents.",
                    ));
                }
                Ok(self.replace_game(new_game_with_rivals(
                    seed,
                    mode,
                    rivals.as_deref().unwrap_or(&[rival]),
                )?))
            }
            Request::Load { snapshot } => {
                let saved = starforge_core::Snapshot::from_json(&snapshot)
                    .map_err(|e| ValidationError::new("invalid_snapshot", e.to_string()))?;
                let seats = &saved.scenario.player_ids;
                let expected: Vec<_> = (1..=seats.len() as u8).map(PlayerId).collect();
                let valid = saved
                    .config
                    .balance
                    .skirmish
                    .as_ref()
                    .map_or(seats.len() == 1, |config| {
                        (1..=4).contains(&seats.len()) && config.bot_players == seats[1..]
                    });
                if !valid
                    || !saved.config.balance.spatial
                    || seats != &expected
                    || !saved.state.players.iter().map(|p| &p.player_id).eq(seats)
                {
                    return Err(ValidationError::new(
                        "invalid_snapshot",
                        "Expected a solo opening or one to four consecutive competitive seats.",
                    ));
                }
                if !saved.has_valid_orbital_layout() {
                    return Err(ValidationError::new(
                        "invalid_snapshot",
                        "Invalid orbital layout in snapshot",
                    ));
                }
                Ok(self.replace_game(GameSession::from_snapshot(saved)))
            }
            Request::Save => {
                let snapshot = self
                    .game()?
                    .snapshot_json()
                    .map_err(|e| ValidationError::new("save_failed", e.to_string()))?;
                Ok(json!({"ok":true,"snapshot":snapshot}))
            }
            Request::Frame { events_from } => {
                SeatCall::Frame { events_from }.dispatch(self.game()?, seat)
            }
            Request::Step { ticks } => {
                let session = self.game()?;
                if !session.scenario().player_ids.contains(&seat) {
                    return Err(ValidationError::new(
                        "unknown_player",
                        "Choose an occupied seat.",
                    ));
                }
                if ticks == 0
                    || session
                        .current_tick()
                        .0
                        .checked_add(u64::from(ticks))
                        .is_none()
                {
                    return Err(ValidationError::new(
                        "invalid_ticks",
                        "Step requires a positive, representable tick interval",
                    ));
                }
                for _ in 0..ticks {
                    if session.state().victory != starforge_core::VictoryState::Ongoing
                        || session
                            .state()
                            .players
                            .iter()
                            .any(|p| p.player_id == seat && p.defeated)
                    {
                        break;
                    }
                    session.advance_tick();
                }
                Ok(json!({"ok":true,"tick":session.current_tick().0}))
            }
            Request::Command { command } => {
                SeatCall::Command { command }.dispatch(self.game()?, seat)
            }
        }
    }
}

#[cfg(target_arch = "wasm32")]
mod abi {
    use super::*;
    use std::{
        cell::{Cell, RefCell},
        collections::BTreeMap,
    };
    thread_local! {
        static SIM: RefCell<BrowserModule> = RefCell::default();
        // Own buffers until the caller frees them. Validate both pointer and
        // length before accessing memory supplied through the raw ABI.
        static BUFFERS: RefCell<BTreeMap<u32, Vec<u8>>> = RefCell::default();
        static LAST_LEN: Cell<u32> = const { Cell::new(0) };
    }
    fn store(mut bytes: Vec<u8>) -> u32 {
        let ptr = bytes.as_mut_ptr() as u32;
        BUFFERS.with_borrow_mut(|b| b.insert(ptr, bytes));
        ptr
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn sf_alloc(len: u32) -> u32 {
        let mut bytes = Vec::new();
        if bytes.try_reserve_exact((len as usize).max(1)).is_err() {
            return 0;
        }
        bytes.resize(len as usize, 0);
        store(bytes)
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn sf_free(ptr: u32, len: u32) {
        BUFFERS.with_borrow_mut(|b| {
            if b.get(&ptr).is_some_and(|v| v.len() == len as usize) {
                b.remove(&ptr);
            }
        });
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn sf_call(ptr: u32, len: u32) -> u32 {
        let response = BUFFERS.with_borrow(|buffers| {
            if let Some(bytes) = buffers.get(&ptr).filter(|v| v.len() == len as usize) {
                SIM.with_borrow_mut(|sim| sim.dispatch(bytes))
            } else {
                json!({"ok":false,"code":"invalid_buffer","message":"Unknown request buffer or length"})
            }
        });
        let bytes = response.to_string().into_bytes();
        LAST_LEN.set(bytes.len() as u32);
        store(bytes)
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn sf_last_len() -> u32 {
        LAST_LEN.get()
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod mind_tests;

#[cfg(test)]
mod war_tests;

#[cfg(test)]
mod escalation_tests;

#[cfg(test)]
mod ffa_tests;
