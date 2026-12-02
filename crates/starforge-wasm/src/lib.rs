use serde::Deserialize;
use serde_json::{Value, json};
use starforge_content::{compile_scenario_bundle, parse_ruleset_document, parse_scenario_document};
use starforge_core::{
    GameSession, MatchSeed, PlayerId, SessionId, ValidationError,
    frame::{Command, MatchMode},
};

const PLAYER: PlayerId = PlayerId(1);
const RULESET: &str = include_str!("../../../content/ruleset.opening.yaml");
const SCENARIO: &str = include_str!("../../../scenarios/opening.yaml");

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum Request {
    NewGame {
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
    if !(1..=3).contains(&rivals.len())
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
            .map_err(|e| ValidationError::new("invalid_request", e.to_string()))
            .and_then(|request| self.handle(seat, request));
        result.unwrap_or_else(|e| json!({"ok":false,"code":e.code,"message":e.message}))
    }
    fn game(&mut self) -> Result<&mut GameSession, ValidationError> {
        self.session
            .as_mut()
            .ok_or_else(|| ValidationError::new("no_game", "Start or load a game first"))
    }

    fn handle(&mut self, seat: PlayerId, request: Request) -> Result<Value, ValidationError> {
        match request {
            Request::Preview { command } => {
                Ok(json!({"ok":true,"preview":self.game()?.preview(seat,command)?}))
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
                self.session = Some(new_game_with_rivals(
                    seed,
                    mode,
                    rivals.as_deref().unwrap_or(&[rival]),
                )?);
                Ok(json!({"ok":true}))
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
                        (2..=4).contains(&seats.len()) && config.bot_players == seats[1..]
                    });
                if !valid
                    || !saved.config.balance.spatial
                    || seats != &expected
                    || !saved.state.players.iter().map(|p| &p.player_id).eq(seats)
                {
                    return Err(ValidationError::new(
                        "invalid_snapshot",
                        "Expected a solo opening or two to four consecutive competitive seats.",
                    ));
                }
                let bodies = &saved.state.locations;
                if bodies.is_empty()
                    || bodies.iter().any(|b| {
                        b.orbit.is_none_or(|o| {
                            o.radius == 0 || o.period_ticks == 0 || o.phase_mdeg >= 360_000
                        }) || starforge_core::orbit::position(
                            b.location_id,
                            0,
                            bodies.len(),
                            |id| bodies.iter().find(|l| l.location_id == id)?.orbit,
                        )
                        .is_none()
                    })
                {
                    return Err(ValidationError::new(
                        "invalid_snapshot",
                        "Invalid orbital layout in snapshot",
                    ));
                }
                self.session = Some(GameSession::from_snapshot(saved));
                Ok(json!({"ok":true}))
            }
            Request::Save => {
                let snapshot = self
                    .game()?
                    .snapshot_json()
                    .map_err(|e| ValidationError::new("save_failed", e.to_string()))?;
                Ok(json!({"ok":true,"snapshot":snapshot}))
            }
            Request::Frame { events_from } => {
                let frame = self.game()?.frame(seat, events_from)?;
                Ok(json!({"ok":true,"frame":frame}))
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
                        || session.state().players.iter().any(|p| {
                            p.player_id == seat
                                && p.collapse == starforge_core::CommandCollapseState::Defeated
                        })
                    {
                        break;
                    }
                    session.advance_tick();
                }
                Ok(json!({"ok":true,"tick":session.current_tick().0}))
            }
            Request::Command { command } => {
                self.game()?.issue_frame_command(seat, command)?;
                Ok(json!({"ok":true}))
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
        static SIM: RefCell<Simulator> = RefCell::default();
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
