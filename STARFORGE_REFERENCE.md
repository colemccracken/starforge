# Starforge Reference

Status: Draft 0.1  
Audience: Internal design alignment  
Scope: Core game design only. Engine, API, CLI, UI, networking, and implementation architecture are intentionally out of scope for this document.

## Document Purpose

This document defines the current reference design for **Starforge**, a real-time strategy game about building an interplanetary industrial empire whose most important strategic resource is constrained AI cognition. It is intended to be the source of truth for game concepts, system relationships, canonical terminology, and unresolved design questions before any code is written.

Starforge is built around one central tension: every unit of industrial and computational capacity can be committed either toward expansion, war, resilience, or self-improvement. A player who overinvests in military can be outscaled by a more efficient rival. A player who overinvests in AI growth can be conquered before reaching superintelligence.

## Canonical Vocabulary

- `Planetary Body`: Any major location on the strategic map, including planets, moons, asteroid clusters, and gas giants.
- `Orbital Installation`: A player-built structure in orbit, such as a shipyard ring, defense lattice, solar array or compute platform.
- `Command Nexus`: The structure that establishes sovereignty over a planetary body or orbital installation.
- `Territory State`: The player-relative state of a location: `owned`, `contested`, `neutral`, `destroyed`, or `obscured`.
- `Hostile Remnant`: A localized non-sovereign hostile presence on a neutral world, such as an autonomous defense cluster, rogue colony, or dormant military ruin.
- `Throughput`: Usable AI compute output after datacenter capacity, energy supply, network connection, and infrastructure condition are accounted for.
- `Model Tier`: The current intelligence generation of the player's sovereign model.
- `Training Run`: A long-duration project that consumes throughput and resources to unlock a higher model tier.
- `Agent`: A deployable automation persona that consumes throughput while active and operates inside a defined role.
- `Research Capacity`: The share of infrastructure and throughput committed to technology advancement.
- `Military Production Capacity`: The ability of yards, foundries, and works to create fleets, transports, defenses, and ground forces.
- `Takeover Outcome`: A successful conquest in which control of a location changes hands and surviving production is transferred in damaged form.
- `Destruction Outcome`: A terminal military result in which a planetary body is rendered permanently unusable for future production.
- `Relay Network`: The network that links owned territories into a unified empire economy and compute pool.

## 1. Vision and Pillars

### Premise

Starforge is an RTS set within a single procedurally generated solar system. Each player begins on a homeworld and attempts to dominate the system by expanding industry, coordinating military campaigns, and scaling a local sovereign AI model into a superintelligence before opponents can stop it.

The game is not about directly scripting AI during play. The player deploys and retires predefined agents, allocates scarce throughput, and decides which parts of the empire deserve automation.

### Target Experience

The intended experience is strategic, tense, and legible:

- Expansion should feel powerful but exposed.
- Intelligence should be incomplete enough to make scouting meaningful.
- Compute should feel like a real economic resource, not flavor text.
- Military victory and superintelligence victory should pressure each other throughout the match.
- The player should feel like they are governing an empire, not manually clicking every repair and skirmish.

### Design Pillars

1. `AI as economy`: Compute is a production chain, not a passive upgrade. Datacenters and energy are as strategically important as mines and shipyards.
2. `Automation as tradeoff`: Agents reduce micro and increase efficiency, but they are never free in strategic terms because they consume throughput while active.
3. `Time matters`: Travel, training, repair, and conquest all take time. The game should produce commitments, telegraphed risks, and windows for counterplay.
4. `Imperfect information`: Players can see where bodies are, but they must scout for characteristics and maintain presence to know current activity.
5. `Two valid win paths`: Military conquest and superintelligence must both be credible, interruptible, and readable to opponents.
6. `Strategic permanence`: Captured territory changes the balance of power. Destroyed territory is gone for good.
7. `Generic setting language`: All content uses non-branded, original terminology.

## 2. Player Fantasy and Match Overview

### Player Role

The player is the strategic sovereign of a distributed machine-industrial civilization. They decide where to expand, what to build, how to allocate AI capacity, which worlds to fortify, when to train the next model tier, and whether to capture or annihilate enemy territory.

### What the Player Controls

The player controls:

- Economic development across planets and orbital installations.
- Energy generation and datacenter growth.
- Throughput allocation between automation, research, and training.
- Technology choices and their cumulative effects.
- Military production, fleet movement, invasion, and strategic escalation.
- Agent deployment, retirement, and policy boundaries.

### Match Arc

A typical match follows a three-phase arc:

1. `Opening`: Survey nearby worlds, establish early extraction, stabilize homeworld compute, and deploy the first few agents for maintenance and scouting.
2. `Midgame`: Expand the relay network, contest valuable worlds, choose which research tracks to develop, and decide whether to begin higher-tier training.
3. `Endgame`: Defend or attack decisive infrastructure, force territorial collapse, or channel enough compute into the superintelligence path to end the match.

### Victory Paths

- `Superintelligence Victory`: Reach the final model tier and complete the final ascension sequence.
- `Conquest Victory`: Eliminate all opposing command sovereignty so no opponent can sustain a functioning empire.

## 3. Core Game Loop

### Primary Loop

The core loop is:

1. Survey and claim new locations.
2. Extract resources and expand industrial infrastructure.
3. Increase energy and datacenter capacity.
4. Convert capacity into usable throughput.
5. Spend throughput on agents, research, and training.
6. Build fleets and defenses to secure the empire.
7. Contest and conquer valuable enemy locations.
8. Concentrate enough strategic advantage to achieve one of the two victory paths.

### Secondary Loops

- `Maintenance loop`: Infrastructure degrades, faults, and must be repaired or replaced.
- `Automation loop`: Agents reduce operational burden, but they compete for throughput with every other compute demand.
- `Progression loop`: Research improves infrastructure and warfare; training improves the model itself.
- `Control loop`: Ownership changes what a player can see, build, and exploit.
- `Recovery loop`: Raids, outages, and failed offensives create instability that must be corrected before growth resumes.

### Core Tensions

- Throughput spent on agents is not available for training.
- Throughput spent on training is not available for agents or research.
- Military expansion without relay and maintenance support becomes brittle.
- Greedy compute scaling creates obvious military targets.
- Conquest is often more profitable than destruction, but destruction may be the correct denial move.

## 4. World and Map Model

### Solar System Structure

Enter a system name or a numeric seed to replay a map with the same mode and table size. For example, **Vaelora** and **482913** both select the same F2 star. Names ignore case. The first million seeds each have a single word. Larger numbers use hyphenated words, up to four for a 64-bit seed.

Each star has a spectral class from F (yellow-white), G (yellow), K (orange) or M (red), with a subclass from 0 through 9. The letter determines the habitable zone. The subclass varies the size of the disc and glow on the map without affecting orbits.

Each match takes place in one procedurally generated solar system. The tutorial has 10–11 bodies. Solo and two-player maps have 12–14 in Skirmish or 14–16 in Full. Twin moons require at least 14 bodies. With three or four players, each seat contributes four planets in Skirmish or five in Full, plus its one or two moons. All maps in these modes have three shared sites.

The seed first selects a star. Brighter stars move the habitable zone outward. Each seat begins on the same orbit at the center of that zone. The distances are compressed for gameplay and use the same units as the map.

| Star | Habitable zone | Home radius |
| --- | ---: | ---: |
| Red dwarf | 416–624 | 520 |
| Orange dwarf | 480–720 | 600 |
| Yellow dwarf | 544–816 | 680 |
| Yellow-white star | 608–912 | 760 |

Habitable planets occur only inside the zone. Ice worlds occur only beyond it. Hot orbits favor volcanic and barren worlds. Outer orbits favor belts, giants and ice, with more ice farther out. A gas giant can occasionally orbit close to its star. Every player has access to a matched gas giant even in systems without ice worlds.

Four additional settings vary independently of the star. All five settings carry across Skirmish and Full and across table sizes. The mode and number of players change how many worlds fit around the star. Changing a bot's personality or replacing it with a human preserves the geography. Solo uses the duel map with the second home vacant.

| Setting | Possible values | Effect |
| --- | --- | --- |
| Spacing | 0 (compact) through 100 (frontier) | Gas giants and other shared rings move outward as spacing increases. Homeworlds, local expansion targets and the three central sites stay in their own orbital bands. |
| Planet focus | Habitable worlds, ice worlds, asteroid belt or volcanic worlds | The chosen type gets a ring of matching worlds on a climate-weighted orbit. When a duel has one spare body, a belt or volcano sits by the central sites. A habitable or ice world instead passes midway between the two home directions during the opening. |
| Moons per home | One or two | Every home has a high-energy moon. A second moon starts with larger stockpiles on the opposite side of the same orbit. Both begin unclaimed. |
| Orbital speed | 0.5×, 0.75×, 1×, 1.25× or 1.5× | All bodies orbiting the star share a speed multiplier. Faster orbits bring the same launch windows around sooner. Local moon periods, ship speeds and the match clock stay the same. |

Star type, spacing, planet focus and moon count use uniform draws. One third of systems have standard orbital speed. The other four rates each have a one-in-six chance. These 16,160 combinations still allow different terrain, orbital radii and starting angles. For example, seeds 9861, 31504, 20892, 27061 and 40268 all have a yellow-white star, spacing 93, an asteroid belt and two moons per home. They cover the five orbital speeds from slowest to fastest.

Each home has the same starting infrastructure, productive terrain and orbital capacity. Each player can afford to survey and claim a high-energy moon and a separate, safe, rich barren world using starting supplies alone. The inner system contains the Deep Vein, the guarded Dormant Array and the Tidal Furnace. The Dormant Array sits on a volcanic world close to the star, with a level-three datacenter and the usual volcanic wear.

### Opening parity

For every departure tick from 0 through 240, the generator compares independent, uncontested expeditions from every home at starting speed. A probe surveys the target. If the target is guarded, a pacification flight follows. A colony ship departs as soon as the target is clear. Each leg starts from the current orbit of the homeworld. Probes and colony ships aim for the target's position at arrival.

| Destination | Longest allowed trip | Largest allowed gap between players |
| --- | ---: | ---: |
| Home moon, using the slower route for twins | 30 ticks | 1 tick |
| Nearest safe rich barren world, distinct for every start | 45 ticks | 8 ticks |
| Nearest unguarded world other than a moon or home | — | 8 ticks |
| Nearest unguarded high-yield source of volatiles or rare materials, checked separately | — | 25 ticks each |
| Deep Vein, Dormant Array and Tidal Furnace, checked separately | — | 25 ticks each |

The developer command `starforge-cli map-parity --seed Vaelora` shows the slowest trip from each home and the largest difference at a **common** launch tick. Two players can have identical worst times and still have different launch windows. The comparison measures opening access. Later expansion, upgrades, player actions and victory odds are outside its scope.

The generator tries up to eight sets of orbital phases for the same seed, terrain, star and four other settings. Its last resort spaces matching groups evenly. Even this layout must pass every check or generation fails. Existing saves retain their original maps, orbital periods and any earlier archetype label. Maps created before stellar zones omit the star. The tutorial and saves from before the assessment have no report.

### Planetary bodies

The map includes:

- Habitable planets
- Barren worlds
- Volcanic worlds
- Ice worlds
- Moons
- Asteroid clusters
- Gas giants

Gas giants and asteroid clusters are not conquered through surface occupation, but they can host extraction and orbital infrastructure.

Some neutral worlds are purely empty opportunities, while others contain:

- Passive environmental hazards
- Dormant defense infrastructure
- Active hostile remnants

Hostile remnants are localized obstacles rather than full rival factions. They cannot win the match, expand like players, or establish solar-system sovereignty, but they can defend valuable sites and punish underprepared early expansion.

### What Is Visible at Match Start

At match start, all players can see:

- The star and orbital layout
- The location of every planetary body
- The rough body class of each location

Players cannot initially see:

- Resource profile
- Environmental hazards
- Build potential
- Existing neutral strategic traits
- Current enemy activity outside observed areas

### Survey Rules

Locations must be surveyed before their detailed value is known. Survey can be performed by scout drones, survey fleets, or advanced sensor infrastructure.

Survey reveals:

- Resource deposits
- Development potential
- Environmental risk
- Special strategic traits, if any

Surveyed information remains known permanently unless the location is destroyed.

### Orbital Installations

Each eligible body has a limited set of orbital slots. Orbital installations are critical because they determine whether a location can connect to the empire, build fleets, extend sensor coverage, or host offworld compute.

All four orbital installations first become available at Analytical, starting at level 2. Each uses one berth regardless of level. A blockade shuts down solar arrays, compute platforms and defense lattices. A shipyard can keep building warships with local materials.

- Shipyard ring
- Defense lattice
- Solar array
- Compute platform

Every colony has a built-in relay uplink.

### Territory States

`Neutral`
: No player has established sovereignty. The location may be surveyed, exploited lightly, or claimed.

`Owned`
: A single player controls the command nexus and no active opposing claim is underway.

`Contested`
: Two or more players have meaningful military presence or an invasion/claim action is unresolved. Contested locations reveal more information to involved players and operate at reduced efficiency.

`Destroyed`
: The location has been rendered permanently unusable for future production and cannot be claimed again.

`Obscured`
: A player-relative information state indicating that the location exists but current activity is not visible. The underlying territory may still be owned or contested by someone else.

### Relay Network Rule

An owned location contributes fully to the empire only while linked to an operational relay network. A connected location can share resources, research output, and throughput with the wider empire. A disconnected location continues to function locally through standing orders and local production, but it loses access to empire-wide throughput, advanced sovereign-model services, and active agent support until connection is restored.

This makes orbital relays strategic targets and prevents remote expansion from becoming frictionless.

### Travel

Colony ships, reinforcements, invasions and withdrawals use the same drive. From the same origin at the same tick, they have the same flight time to a given world. They launch immediately. Colony packages and military units keep their separate production and material costs.

- Ships inherit the launch world's velocity, including the motion of a moon's parent. They accelerate for half the trip and change thrust at the midpoint to match the destination's position and velocity at arrival.
- Survey probes accelerate through the flyby and transmit their findings as they pass. Their acceleration limit is eight times the crewed limit of one orbital unit per tick squared.
- The engine chooses the first whole tick at which the transfer is possible. There is no added delay or time cap. For stationary endpoints a distance `D` apart, a crewed trip takes `2√D` ticks and a probe takes `√D / 2`, rounded up. Moving worlds can shorten or lengthen the trip.
- Flight bonuses raise the acceleration limit before the intercept is calculated. The listed percentages describe time savings for stationary endpoints. Colony Tugs and Escort Drives stack for all crewed transfers. A ship already in flight keeps its arrival tick.
- Sensors check the ship's position along its route. Defenders see incoming fleets for the last 40 ticks, or from launch on shorter routes. Sensors can reveal the fleet earlier.

Raids, remnant pacification and strategic strikes use separate mission timing rules.

## 5. Economy Model

### Resource and Capacity Model

Starforge uses a hybrid model of stockpiled resources and live capacities.

#### Stockpiled Resources

- `Common Materials`: Standard construction and repair input used in almost all structures and units.
- `Volatiles`: Fuel-like material used for propulsion, high-output energy systems, and some strategic munitions.
- `Rare Materials`: Advanced industrial input used in higher-tier datacenters, sensors, research, training runs, and strategic weapons.

#### Live Capacities

- `Energy`: Continuous power generation required to operate infrastructure and compute.
- `Datacenter Capacity`: Installed compute infrastructure before energy and condition limits are applied.
- `Throughput`: Usable AI compute available to the player after all constraints.
- `Research Capacity`: Scientific and analytical effort available for technology progression.
- `Military Production Capacity`: Shipyard and foundry bandwidth used to build combat assets.

### Planetary Output

Each owned location has a resource profile and development ceiling. Worlds differ in:

- Extraction richness
- Energy potential
- Environmental wear
- Surface build capacity
- Orbital build capacity
- Strategic position

No world is universally best. Some excel at compute, some at fuel or defense, and some mainly matter because they sit on important routes.

### Development Rule

An installation or research project requires the model age that matches its level. Level 1 is Foundation, level 2 Analytical, level 3 Strategic and level 4 Transcendent. The first build starts at the first available level. After that, upgrade one step at a time. For example, a Strategic empire can build a level 3 arsenal directly but must wait for Transcendent to upgrade it to level 4. The fifth model state ends the match and has no upgrades.

Connected worlds spend from empire stockpiles. A disconnected world uses local stores until the relay recovers. Prices and build time start at the first available step, even for late unlocks. Repairs restore the existing level.

World limits still apply. Habitable planets allow level 4. Gas giants allow level 3 and cannot host surface datacenters. Asteroid clusters and moons stop at level 2. Volcanic and ice worlds allow level 3, with level 4 energy producers on volcanic worlds and level 4 datacenters on ice worlds. Barren worlds stop at level 3 except for datacenters, which stop at level 1. A world whose limit falls below an installation’s starting level cannot build it.

### Installation benefits by level

These are totals for one working installation in a Full match, before local modifiers. A dash means that level is unavailable. The first build grants the full amount shown. After that, subtract adjacent columns to find the gain. Press **T** and choose **Upgrades**, or click a building name, to see costs, prerequisites, world limits and the next upgrade on a specific colony.

| Installation | Benefit | L1 | L2 | L3 | L4 |
| --- | --- | ---: | ---: | ---: | ---: |
| Mining site | Share of base deposit yield | 100% | 150% | 200% | 250% |
| Energy producer | Energy | 40 | 80 | 120 | 160 |
| Datacenter | Compute capacity | 40 | 80 | 120 | 160 |
| Military works | Landing defence | 12 | 24 | 36 | 48 |
| Military works | Ground forces supported | 6 | 12 | 18 | 24 |
| Military works | Warheads stopped per salvo | 1 | 1 | 2 | 2 |
| Solar array | Energy | — | 76 | 114 | 152 |
| Compute platform | Compute capacity | — | 76 | 114 | 152 |
| Shipyard ring | Warships supported | — | 8 | 12 | 16 |
| Defence lattice | Orbital defence | — | 44 | 66 | 88 |
| Defence lattice | Warheads stopped per salvo | — | 2 | 3 | 4 |
| Strategic arsenal | Warheads stored at one site | — | — | 12 | 16 |
| Ascension complex | Site for the final training run | — | — | — | 1 |

- **Mines** gain 50 percentage points of base yield per upgrade. The game applies material focus, deposits and bonuses before rounding down. A 1-unit base yield can still produce 1 at level 2. The world card shows actual income under current conditions.
- **Surface power and compute** vary with local traits, world type and bonuses. A solar array captures energy independently of surface energy potential. Extra capacity needs matching power to increase throughput.
- **Military works** defend against landings and train ground forces from Foundation. At Analytical, build a shipyard and escort troops with warships to move or attack. Each upgrade raises empire-wide unit support. Upgrading the installation leaves production time unchanged. Rapid Assembly cuts six ticks per unit. Military works gain one interception each at levels 1 and 3 in games with strategic strikes.
- A **strategic arsenal** needs Military level 3 and a working level 3 datacenter on the same world. An **ascension complex** needs a working level 4 datacenter there and must stay connected during ascension.

### Energy and Datacenter Relationship

Datacenters do not generate throughput on their own. Compute becomes usable only when enough energy is allocated to support it.

The governing rule is:

`usable throughput = min(adjusted datacenter capacity, energy-supported compute) x network and condition modifiers`

Where:

- `adjusted datacenter capacity` is installed capacity after technology, condition, and local penalties
- `energy-supported compute` is the amount of compute that can be powered by available energy
- `network and condition modifiers` represent relay status, maintenance faults, and local disruption

This means a player can bottleneck on either power or compute infrastructure.

### Throughput Budget Rule

Throughput is consumed in the following order:

1. Baseline sovereign model upkeep
2. Mandatory empire services and safety systems
3. Player-pinned high-priority projects
4. Active training runs
5. Active agents
6. Research acceleration and optional analysis tasks

If available throughput drops below demand, lower-priority consumers are throttled or suspended first.

### Maintenance and Wear

All critical infrastructure accumulates wear over time. Wear grows faster under:

- High utilization
- Environmental hostility
- Combat damage
- Deferred repairs
- Emergency overdrive

Infrastructure can enter three failure states:

- `Degraded`: Reduced output and rising incident risk
- `Critical`: Severe penalties and imminent outage risk
- `Offline`: No output until repaired

Maintenance requires materials, time, and local labor. Maintenance agents improve detection, prioritization, and response time but do not remove upkeep costs.

### Economic Failure States

Economic crises are intended to be recoverable but painful. Major failure modes are:

- Power deficits that idle compute and production
- Relay cuts that isolate outer worlds
- Deferred maintenance that cascades into outages
- Overbuilt datacenters that cannot be powered
- Aggressive training commitments that starve the operating empire

### Economic Tradeoffs

Players are expected to make meaningful choices between:

- Building wider vs deepening existing worlds
- Power scaling vs datacenter scaling
- Reliable infrastructure vs overdriven burst output
- Automation spending vs manual strategic control
- Defensive hardening vs forward military production

## 6. AI and Agent Systems

### Sovereign Model

Each player possesses a sovereign local model that represents the empire's machine intelligence. In fiction, it is a distributed cognition spanning the player's datacenter network. Mechanically, it is the system that turns throughput into automation, analysis, and eventual superintelligence.

The sovereign model always consumes a baseline amount of throughput simply to remain active. Higher model tiers require more baseline upkeep but provide stronger benefits.

### Model Tiers

The operational progression uses four playable model tiers:

1. `Foundation`: Basic automation and low-level analysis
2. `Analytical`: Better optimization, scouting, and research support
3. `Strategic`: Stronger military coordination, empire planning, and throughput efficiency
4. `Transcendent`: Final pre-victory tier required for the superintelligence endgame

There is also a terminal fifth state:

- `Superintelligent`: The match-ending state reached when a Transcendent empire completes its final ascension project

The fifth state is not a normal operational tier. Reaching it ends the match immediately.

Full matches use these base training requirements. Strategic requires a connected, working datacenter of at least level 2. The ascension complex requires a working level-four datacenter.

| Target | Throughput | Connected worlds | Base ticks | Time at 1× |
| --- | ---: | ---: | ---: | ---: |
| Analytical | 90 | 3 | 60 | 1 min |
| Strategic | 280 | 4 | 120 | 2 min |
| Transcendent | 510 | 5 | 180 | 3 min |
| Superintelligent (Ascension) | 775 | 5 | 300 | 5 min |

The opening tutorial and Skirmish use the same training times as Full. The tutorial ends at Analytical. Skirmish ends at Strategic, where the final run requires 340 throughput, four connected worlds and a level 2 datacenter.

### Training Runs

Training runs are long-duration strategic projects that convert throughput and rare resources into permanent model progression.

Training run rules:

- Only one training run may be active per player at a time.
- A training run consumes reserved throughput for its full duration.
- A training run also consumes materials, especially rare materials, during setup and execution.
- Training cannot be paused. It may only continue or be canceled.
- Canceling a run loses all elapsed time and a meaningful portion of committed resources.
- Completing a standard run unlocks the next operational model tier and allows the player to switch to it.
- The final ascension project pushes a player from `Transcendent` into the terminal fifth state; if it completes, the match ends immediately in that player's favor.

Training is intentionally comparable to advancing an age in a classic RTS: it is a public strategic commitment with opportunity cost.

### Agents

Agents are deployable automation personas that the player activates, assigns, and retires. Agents are not programmed by the player during a match. They are selected from a catalog of role templates.

Deploying an agent has no separate activation cost, but every active agent reserves throughput while it is running.

### Agent Performance Rule

Agent effectiveness depends on three factors:

- Active model tier
- Reserved throughput
- Relevance of the agent's domain to the local task

An under-provisioned agent works slowly, misses optimization opportunities, and responds poorly to bursts of problems. A properly provisioned agent resolves work quickly and reliably. Additional throughput above nominal needs has diminishing returns.

### Agent Limits

There is no hard numeric cap on deployed agents. The real cap is strategic: every new active agent consumes throughput that could have funded training, research, or higher-priority automation.

### Agent Authority Boundaries

Agents may:

- Reorder repairs within their domain
- Optimize production queues inside policy limits
- Respond to maintenance incidents
- Route scouts and logistics assets
- Manage local defensive posture
- Execute standing military doctrines

Agents may not, without explicit player authorization:

- Start or cancel training runs
- Launch strategic weapons
- Scuttle planets or self-destruct infrastructure
- Permanently change empire-wide doctrine
- Trigger ascension victory projects

This boundary keeps automation powerful without making the player feel removed from decisive choices.

### Agent Role Taxonomy

Canonical agent families are:

- `Maintenance Overseer`: Repairs, spare-part allocation, fault triage
- `Economic Optimizer`: Local production priorities, expansion sequencing, infrastructure load balancing
- `Logistics Coordinator`: Relay restoration, transfer readiness, transport staging, reinforcement routing
- `Scout Director`: Survey coverage, route probing, sensor tasking, intel refresh
- `Research Director`: Assigns compute and lab focus to active technology projects
- `Battle Coordinator`: Fleet formations, target priorities, reserve timing, defensive reactions

Additional specialized agents may exist later, but these are the core roles.

### Manual Play Without Agents

The empire remains functional without specialized agents because production queues, movement orders, and basic state progression still operate. What the player loses is optimization, responsiveness, and the ability to manage many simultaneous local problems efficiently.

This is essential: agents increase effective scale, but they must not become mandatory for the game to function at all.

### Disconnected Automation Rule

Disconnected worlds lose access to advanced automation entirely. They may continue executing:

- Existing production queues
- Standing military posture
- Basic local defensive responses
- Manual player-issued orders

They may not benefit from:

- Active specialized agents
- Empire-wide optimization
- Training participation
- Advanced autonomous maintenance and analysis

This makes relay disruption a meaningful military and economic weapon.

## 7. Technology and Progression

### Research Inputs

Training advances your model to a new age. Research buys lasting improvements within an age. Both draw on the same free throughput.

Research needs a connected, working datacenter. **Free throughput determines how many projects can run together**, even in the same track and age. Starting each project spends its materials and reserves its throughput. For example, Heliostat Tracking and Optimizer Pruning each need 28 throughput. With 56 free and enough materials, you can run both at once.

After upkeep, training and agents have priority over research. Projects draw throughput in start order. A project that no longer fits pauses and keeps its progress. Smaller projects can still run. Cancelling a project loses its progress and materials and leaves the others in place.

### Core Technology Branches

Press **T** to open the full-screen tree. **Research** shows all five tracks together, with **61 projects** in a competitive Full match. Switch from **Overview** to **Cards** to compare benefits, materials, throughput and time. For example, Rapid Retooling takes a mine’s switch time from **10s → 0s**.

Select a project to see its description, requirements and exact effects on the right. On narrow screens, use **Back to tree** to return to the list. Choose **Start research** to begin an available project or press **R** from the map to manage projects in the Research drawer. **Upgrades** has the same two views. During play, choose a world to see its next upgrade costs and production changes.

- **Every project is available once.** Finishing one leaves all other projects in that age available.
- **One project opens the next age of its track.** You also need the matching model tier. Economy starts at Foundation. The other four tracks begin at Analytical.
- **All tracks can reach Transcendent.** Earlier projects remain available, even after you finish a later one.
- **Benefits accumulate.** For example, Simulator Drills saves four ticks per ground unit. Rapid Assembly saves another six, for ten ticks saved per ground unit.

Skirmish ends at Strategic and includes projects through Analytical. Solo omits Military. The opening tutorial ends at Analytical and has no research.

Each row gives the additional benefit, base duration in productive ticks, reserved throughput and setup cost. Materials are listed in **common / volatiles / rare** order. Levels 1 through 4 correspond to Foundation, Analytical, Strategic and Transcendent.

#### Economy

Switching deposits, opening trade routes and moving colony ships serve different needs. For example, Rapid Retooling keeps a mine producing during a switch. Optical Sorters pays off each tick that a connected mine stays on common materials.

| Level | Project | Additional benefit | Ticks | Throughput | Materials |
| ---: | --- | --- | ---: | ---: | ---: |
| 1 | **Neural Prospecting** | Mine output increases by 20%. | 30 | 20 | 80 / 20 / 25 |
| 2 | **Route Optimization** | Mine output increases by 15%. Expeditions take 12% less time. | 50 | 55 | 200 / 120 / 175 |
| 2 | **Rapid Retooling** | Switch a mine’s material instantly without losing output. | 50 | 55 | 200 / 120 / 175 |
| 2 | **Probe Slingshots** | Survey flights take 20% less time on a flyby. | 25 | 28 | 100 / 60 / 88 |
| 2 | **Optical Sorters** | Each connected mine extracting common materials adds 1 common per tick. | 25 | 28 | 100 / 60 / 88 |
| 3 | **Autonomous Logistics** | Mine output increases by 15%. Expeditions take 10% less time. Connected worlds gain 30% more construction work per tick. | 90 | 105 | 420 / 300 / 340 |
| 3 | **Automated Market Making** | Trade any material at 3 to 1 on the exchange. | 90 | 105 | 420 / 300 / 340 |
| 3 | **Colony Tugs** | Colony ships and fleets take 15% less time. | 45 | 53 | 210 / 150 / 170 |
| 3 | **Cryotraps** | Each connected mine extracting volatiles adds 1 volatile per tick. | 45 | 53 | 210 / 150 / 170 |
| 4 | **Embodied Intelligence** | Mine output increases by 15%. Connected worlds gain 50% more construction work per tick. | 130 | 165 | 780 / 500 / 620 |
| 4 | **Closed-Loop Fabrication** | Recycle in one tick and recover 90% of construction materials. | 130 | 165 | 780 / 500 / 620 |
| 4 | **Isotope Separation** | Each connected mine extracting rare materials adds 1 rare per tick. | 65 | 83 | 390 / 250 / 310 |
| 4 | **Repair Drones** | New installation repairs take 20% less time. | 65 | 83 | 390 / 250 / 310 |

#### Training

Training discounts apply to new runs, including ascension. Tensor Streaming and Speculative Validation apply only to ascension. Starting research during a run leaves that run’s original bill and timing in place.

| Level | Project | Additional benefit | Ticks | Throughput | Materials |
| ---: | --- | --- | ---: | ---: | ---: |
| 2 | **Mixed Precision** | New training runs, including ascension, take 10% less time. | 50 | 55 | 200 / 120 / 175 |
| 2 | **Gradient Accumulation** | New training runs, including ascension, reserve 50 less throughput. | 50 | 55 | 200 / 120 / 175 |
| 2 | **Batch Packing** | New training runs and ascension cost 20% fewer volatiles. | 25 | 28 | 100 / 60 / 88 |
| 2 | **Sample Reuse** | New training runs and ascension cost 20% fewer common materials. | 25 | 28 | 100 / 60 / 88 |
| 3 | **Curriculum Learning** | New training runs, including ascension, take 10% less time. | 90 | 105 | 420 / 300 / 340 |
| 3 | **Synthetic Data** | New training runs and ascension cost no rare materials. | 90 | 105 | 420 / 300 / 340 |
| 3 | **Parallel Labs** | Research progresses 25% faster while training or ascension has compute. | 45 | 53 | 210 / 150 / 170 |
| 3 | **Experiment Cache** | The Research Director reserves 12 less throughput. | 45 | 53 | 210 / 150 / 170 |
| 4 | **Model Distillation** | New training runs, including ascension, take 15% less time. | 130 | 165 | 780 / 500 / 620 |
| 4 | **Checkpoint Replication** | A run at a lost or cut-off site transfers to another connected, working ascension complex if one is available. | 130 | 165 | 780 / 500 / 620 |
| 4 | **Tensor Streaming** | New ascension runs reserve 35 less throughput. | 65 | 83 | 390 / 250 / 310 |
| 4 | **Speculative Validation** | New ascension runs take 5% less time. | 65 | 83 | 390 / 250 / 310 |

#### Inference

Surface production and orbital production have separate upgrades. A level 2 solar array gains 12 energy from Heliostat Tracking. With Orbital Mesh, adding a compute platform there also activates the bonus for the pair.

| Level | Project | Additional benefit | Ticks | Throughput | Materials |
| ---: | --- | --- | ---: | ---: | ---: |
| 2 | **Adaptive Power Routing** | Surface energy production increases by 20%. Datacenter capacity increases by 20%. | 50 | 55 | 200 / 120 / 175 |
| 2 | **Edge Inference** | Each working, connected datacenter adds 30 capacity regardless of level. | 50 | 55 | 200 / 120 / 175 |
| 2 | **Optimizer Pruning** | The Economic Optimizer reserves 8 less throughput. | 25 | 28 | 100 / 60 / 88 |
| 2 | **Heliostat Tracking** | Working solar arrays on connected worlds add 6 energy per level. | 25 | 28 | 100 / 60 / 88 |
| 3 | **FlashAttention** | Surface energy production increases by 12%. Datacenter capacity increases by 12%. | 90 | 105 | 420 / 300 / 340 |
| 3 | **Orbital Mesh** | A working solar array and compute platform together add 60 energy and 60 capacity on a connected world. | 90 | 105 | 420 / 300 / 340 |
| 3 | **Tensor Relays** | Working compute platforms on connected worlds add 6 capacity per level. | 45 | 53 | 210 / 150 / 170 |
| 3 | **Cryogenic Cooling** | Working datacenters on connected ice worlds add 25 capacity each. | 45 | 53 | 210 / 150 / 170 |
| 4 | **Speculative Decoding** | Surface energy production increases by 16%. Datacenter capacity increases by 16%. | 130 | 165 | 780 / 500 / 620 |
| 4 | **Sparse Experts** | Each deployed agent reserves 20 less throughput. | 130 | 165 | 780 / 500 / 620 |
| 4 | **Flagship Clusters** | Working level 4 datacenters on connected worlds add 20 capacity each. | 65 | 83 | 390 / 250 / 310 |
| 4 | **Geothermal Routing** | Working surface energy producers on connected volcanic worlds add 20 energy each. | 65 | 83 | 390 / 250 / 310 |

#### Defense

Sensor upgrades can cover the whole empire or just selected worlds. Homeworld Radar improves coverage around one site. Lattice Interferometry rewards building working lattices at several sites.

| Level | Project | Additional benefit | Ticks | Throughput | Materials |
| ---: | --- | --- | ---: | ---: | ---: |
| 2 | **Sensor Fusion** | Wear and new relay outages decrease by 10%. Sensor range increases by 65 orbital units. | 50 | 55 | 200 / 120 / 175 |
| 2 | **Patch Synthesis** | Repair installations without spending materials. | 50 | 55 | 200 / 120 / 175 |
| 2 | **Homeworld Radar** | The connected homeworld gains 45 sensor range. | 25 | 28 | 100 / 60 / 88 |
| 2 | **Hardened Bunkers** | Military works on connected worlds accumulate 25% less wear. | 25 | 28 | 100 / 60 / 88 |
| 3 | **Fault Prediction** | Wear and new relay outages decrease by 10%. Sensor range increases by 35 orbital units. | 90 | 105 | 420 / 300 / 340 |
| 3 | **Relay Failover** | Raids and incident cascades cause at most 8 ticks of downtime. Blockades still cut the relay. | 90 | 105 | 420 / 300 / 340 |
| 3 | **Lattice Interferometry** | Connected worlds with a working defense lattice gain 50 sensor range. | 45 | 53 | 210 / 150 / 170 |
| 3 | **Hot Standby** | Controlled shutdowns during incidents take 3 fewer ticks. | 45 | 53 | 210 / 150 / 170 |
| 4 | **Predictive Defense** | Wear and new relay outages decrease by 15%. Sensor range increases by 60 orbital units. | 130 | 165 | 780 / 500 / 620 |
| 4 | **Self-Healing Systems** | Connected installations lose 5 wear each tick, even while offline. | 130 | 165 | 780 / 500 / 620 |
| 4 | **Fault Isolation** | Gain 12 extra ticks to respond to new incidents before the default action. | 65 | 83 | 390 / 250 / 310 |
| 4 | **Spare Parts Depots** | Controlled shutdowns during incidents cost 50% fewer materials. | 65 | 83 | 390 / 250 / 310 |

#### Military

Any level 3 Military project unlocks strategic arsenals and crippling salvos. Any level 4 Military project permits destructive salvos. Unit production discounts include queued units. The arrival alert never delays a launch.

| Level | Project | Additional benefit | Ticks | Throughput | Materials |
| ---: | --- | --- | ---: | ---: | ---: |
| 2 | **Self-Play Tactics** | Units and fixed defenses gain 20% strength. | 50 | 55 | 200 / 120 / 175 |
| 2 | **Distributed Reserves** | Each working shipyard supports 4 extra warships. Each operational military works site supports 4 extra troops. | 50 | 55 | 200 / 120 / 175 |
| 2 | **Escort Drives** | Colony ships and fleets take 15% less time. | 25 | 28 | 100 / 60 / 88 |
| 2 | **Simulator Drills** | Ground forces take 4 fewer ticks to train, including units already queued. | 25 | 28 | 100 / 60 / 88 |
| 3 | **Strategic Ordnance** | Units and fixed defenses gain 15% strength. | 90 | 105 | 420 / 300 / 340 |
| 3 | **Rapid Assembly** | Warships and ground forces take 6 fewer ticks to build, including units already queued. | 90 | 105 | 420 / 300 / 340 |
| 3 | **Modular Hulls** | Warships take 4 fewer ticks to build, including ships already queued. | 45 | 53 | 210 / 150 / 170 |
| 3 | **Ghost Burners** | Raid flights take 20% less time. | 45 | 53 | 210 / 150 / 170 |
| 4 | **Swarm Tactics** | Units and fixed defenses gain 15% strength. New homeworld occupations take half as long. | 130 | 165 | 780 / 500 / 620 |
| 4 | **Payload Fabrication** | New warheads take 30 fewer ticks each. Each arsenal stores 4 extra warheads. | 130 | 165 | 780 / 500 / 620 |
| 4 | **Siege Drives** | Strategic strikes spend 15% less time in flight. The warning period stays the same. | 65 | 83 | 390 / 250 / 310 |
| 4 | **Forward Bases** | Each operational military works site supports 2 extra troops. | 65 | 83 | 390 / 250 / 310 |

### Progression Intent

The research order should reflect a player’s strategy and leave rivals room to respond.

- **Concentrated compute.** Pair Orbital Mesh with Heliostat Tracking and Tensor Relays on worlds with enough orbital berths.
- **Industrial expansion.** Combine faster exploration and claims with targeted mining improvements for the deposits you find.
- **Defensive denial.** Extend sensor coverage around key worlds and reduce the downtime from raids and incidents.
- **Fleet projection.** Choose production savings for the units you build and drive improvements for the missions you launch.
- **Fast ascension.** Reduce the limiting cost of training, then decide how much to invest in shortening the final run or protecting its progress.

## 8. Intel, Fog of War, and Information

### Information States

Each location can be in one of several information states for a given player:

- `Known`: The body exists and its orbit is visible
- `Surveyed`: Its properties are understood
- `Observed`: Current activity is visible because the player has direct sensor coverage or control
- `Tracked`: A moving force is currently being followed
- `Stale`: The player has older information from a prior observation
- `Obscured`: Current details are unknown

### Visibility by Control State

- `Owned`: Full live visibility of infrastructure, queues, fleets, incidents, and local resources
- `Contested`: Live visibility of major combat actions and local force presence; partial uncertainty remains outside active coverage
- `Neutral`: Only surveyed traits are known unless current sensors are present
- `Enemy controlled`: Only stale or current sensor-based information is known
- `Destroyed`: The state is globally visible once confirmed

### Sensor Sources

Primary intel sources are:

- Scout drones
- Patrol fleets
- Defense research and the Scout Director on connected worlds
- Contested ground presence
- Advanced detection technologies

### Information Design Intent

Intel is meant to reward initiative, not pure clicking. The player should be able to create meaningful uncertainty:

- Hide buildup on remote worlds
- Feint with transit routes
- Bluff toward military escalation while pursuing training
- Raid relays to blind or isolate an opponent

At the same time, the system must remain readable enough that losses feel earned, not arbitrary.

## 9. Military and Conflict

### Military Principle

Military action is the enforcement arm of strategy. Fleets are not independent mini-games; they exist to create or deny sovereignty, defend strategic infrastructure, and interrupt the opponent's compute economy or victory timing.

### Unit Families

Core military families are:

- `Scout Drones`: Fast recon and route visibility
- `Escort Craft`: Fast protection against scouts, raiders, and transports
- `Line Warships`: Main fleet combatants for orbital control
- `Siege Vessels`: High-cost ships for breaking defenses and threatening hardened targets
- `Transport Ships`: Move invasion forces, expansion packages, and support payloads
- `Ground Forces`: Required for surface capture
- `Air Defense Wings`: Planetary defensive air or aerospace cover
- `Military Works` provide fixed landing defense and train local troops
- `Strategic Warheads`: Late-game denial and destruction tools

### Military Production

Military works train ground forces from Foundation. Every fleet needs at least one escorting warship, built in an orbital shipyard from Analytical. Defense lattices protect orbit. Strategic arsenals build and launch warheads from Strategic in competitive Full matches.

Military production also competes for materials, energy, and maintenance attention.

### Conflict Layers

Conflict resolves across three layers:

1. `Transit and approach`: Forces commit to movement and reveal intent over time
2. `Orbital control`: Fleets and orbital defenses fight for supremacy around the target
3. `Surface invasion`: Ground forces and planetary defenses determine takeover if the attacker seeks conquest

An attacker cannot capture a developed planet through orbital presence alone. Surface control is required.

### Conquest Rules

Win orbit, then win the landing. Ships alone can blockade a world.

- **Colony** — A successful landing transfers ownership immediately.
- **Original homeworld** — If the original owner still controls it, hold orbit and the surface for 80 ticks after landing (40 with Swarm Tactics). Relief can interrupt the hold. Losing the homeworld eliminates its owner. In a continuing match, that world counts as a colony for future invasions.

**Recovery** begins when ownership changes and lasts 90 ticks. The new owner can use the world immediately. During recovery it produces half its usual output, stationed units fight at half strength and military works provide no fixed defense.

### Takeover Outcome

When a location is captured:

- Command sovereignty changes hands
- Surviving structures transfer in damaged condition
- Military works and defense lattices go offline and need repairs
- The new owner gains access to the location's future economic and military output

Capture is usually the more efficient military outcome because the winner preserves productive value.

### Destruction Outcome

Destruction is a separate and more extreme result. A destroyed planetary body:

- Cannot be claimed again
- Cannot host future production
- No longer contributes resources, compute, or military value
- Remains on the map as a dead location

Planetary destruction requires dedicated strategic escalation. Standard fleet victory does not automatically destroy worlds.

### Why Destroy Instead of Capture

Destruction is appropriate when:

- A world is too fortified to capture before an opposing victory timing
- The attacker wants to deny rare deposits or compute concentration
- The defender is using the world for ascension infrastructure
- The attacker cannot hold the location even if they win the battle

### Strategic Warhead Rules

Any level 3 Military project unlocks arsenals and crippling salvos. A working level 3 datacenter is required at the arsenal site. Military level 4 unlocks destructive salvos. Upgrading an arsenal increases storage but does not unlock a new yield.

They are intended to be rare and decisive, not routine.

Strategic warheads can be countered by dedicated anti-missile defenses on:

- Orbital defense infrastructure
- Planetary defense infrastructure
- Specialized escort and interception screens

This keeps strategic weapons threatening without making them unconditional.

### Military Technology Investment

Military technology increases:

- Fleet efficiency
- Invasion quality
- Defensive resilience
- Strategic range
- Siege capability
- Weapon lethality

This gives military-focused empires a genuine path to overpower a more compute-focused rival before that rival completes ascension.

## 10. Victory, Defeat, and Match End Conditions

### Superintelligence Victory

The superintelligence path culminates in the `Ascension Sequence`.

To begin the ascension sequence, a player must:

1. Unlock the `Transcendent` model tier
2. Control at least one connected `Ascension Complex`, a late-game compute installation built on a developed world or orbital installation
3. Meet the required sustained throughput and energy threshold
4. Avoid active contest on the ascension site while the sequence is channeling

If the sequence completes uninterrupted, the player's sovereign model crosses into the terminal fifth `Superintelligent` state and that player wins immediately.

### How Opponents Counter Ascension

Ascension can be interrupted by:

- Destroying or capturing the ascension site
- Forcing the player's throughput below the required threshold
- Cutting relays that isolate the site from the empire network
- Triggering critical infrastructure failures
- Opening active contest on the site

This keeps the superintelligence path visible and interactive instead of solitary.

### Conquest Victory

The last player holding their original homeworld wins by conquest. Reaching the winning model tier still wins immediately. Solo games end by model victory.

### Defeat State

Capturing or destroying a player's original homeworld eliminates them even if they have other colonies. Those colonies become neutral and retain their installations. Their fleets and projects disappear. Other players’ fleets return from the abandoned colonies. The defeat event names the player and, for a capture, the captor. Other seats continue until a winner emerges.

### Edge Cases

Ownership changes on a successful landing for a colony or at the end of the hold for an original homeworld. A blockade or a cut uplink interrupts the world's contribution to the shared stockpile while its owner retains the world. Combat and model victories resolve in simulation order. The first victory ends the match.

### Comeback Paths

Comebacks are expected to exist through:

- Hidden expansion into underobserved territory
- Relay restoration after a raid
- Retaking an occupied production world
- Targeted strikes on a fragile ascension setup
- Capturing enemy infrastructure instead of merely surviving

## 11. Match Flow Walkthrough

### Opening Phase

The opening is about information and stable foundations.

- The player starts with a homeworld containing a command nexus, basic extraction, initial power generation, an early datacenter, light defenses, and enough production to launch scouts and early expansion units.
- The first meaningful decisions are where to survey, whether to prioritize local compute or additional extraction, and whether to deploy early maintenance or scouting agents.
- Nearby worlds are partially known by location only, so expansion carries risk.

Expected opening tension: a player who races compute may expose themselves militarily, while a player who races military may never reach a sustainable throughput lead.

### Midgame

The midgame begins once multiple worlds are connected and first major fleet actions become plausible.

- Relay network shape starts to matter.
- Outer worlds become attractive but harder to defend.
- Maintenance burden grows.
- Research branching becomes visible in playstyle.
- One player may start a major training run, signaling long-term intent.
- Raids against relays, shipyards, and compute hubs become decisive.

Expected midgame tension: players can no longer do everything. The empire has enough scale that unautomated weaknesses start to punish them.

### Endgame

The endgame revolves around concentrated strategic commitments.

- One player may attempt ascension.
- One player may commit to conquest before ascension becomes unstoppable.
- Strategic weapons and siege platforms enter the decision space.
- Capturing or destroying a single key world can decide the match.

Expected endgame tension: both victory paths become visible, vulnerable, and urgent.

### Design Review Scenarios

The following scenarios should remain valid whenever the document is revised:

- `Opening expansion`: A player must choose between early compute growth, surveying, and fast territorial claim.
- `Throughput crisis`: A power shortfall or datacenter outage forces the player to cut agents, delay research, or cancel military ambitions.
- `Training gamble`: A player begins a higher-tier training run and becomes temporarily easier to raid or outproduce.
- `Hidden enemy growth`: An opponent uses obscured space to prepare fleets or compute infrastructure away from direct observation.
- `Planet invasion`: A target moves from approach to orbital battle to surface capture, with takeover and destruction both remaining possible.
- `Captured production swing`: A successful conquest shifts the economic balance but does not instantly hand the attacker a pristine world.
- `Endgame divergence`: One player commits to ascension while the other commits to military interruption or command collapse.

## 12. Content Taxonomy

### Resource Types

| Type | Role |
| --- | --- |
| Common Materials | Core construction, repairs, standard units, generic infrastructure |
| Volatiles | Fuel-intensive propulsion, advanced power systems, select munitions |
| Rare Materials | Higher-tier compute, sensors, training, strategic systems |
| Energy | Live operational power; required for compute and infrastructure |
| Throughput | Usable sovereign AI compute budget |
| Research Capacity | Technology advancement bandwidth |
| Military Production Capacity | Unit and defense manufacturing bandwidth |

### Infrastructure Families

| Family | Purpose |
| --- | --- |
| Command Nexus | Establishes sovereignty and prevents command collapse |
| Mining Site | Extracts local stockpiled resources |
| Refinery Complex | Improves extraction output and processing efficiency |
| Energy Producer | Generates power for industry and compute |
| Datacenter | Provides compute capacity |
| Relay Uplink | Connects a location to the empire network |
| Shipyard Ring | Produces fleets and orbital logistics assets |
| Military Works | Trains ground forces, protects the surface and intercepts warheads |
| Defense Lattice | Provides orbital protection and anti-missile interception |
| Solar Array | Captures energy in orbit |
| Strategic Arsenal | Builds, stores and launches warheads |
| Compute Platform | Provides offworld compute in orbit |
| Ascension Complex | Hosts the final superintelligence victory project |

Each infrastructure family on a world follows a single progression path rather than allowing arbitrary duplicate build entries in the player-facing model.

### Unit Families

| Family | Role |
| --- | --- |
| Scout Drone | Reconnaissance, survey, route monitoring |
| Escort Craft | Fast anti-scout and anti-transport defense |
| Line Warship | Main orbital battle unit |
| Siege Vessel | Anti-defense and hardened-target specialist |
| Transport Ship | Moves ground forces and expansion packages |
| Ground Force | Captures and defends planetary surfaces |
| Air Defense Wing | Planetary anti-air and aerospace protection |
| Strategic Warhead | Costly denial and destruction tool that can be intercepted by dedicated defenses |

### Agent Roles

| Role | Primary Function |
| --- | --- |
| Maintenance Overseer | Repairs and fault triage |
| Economic Optimizer | Production sequencing and infrastructure balancing |
| Logistics Coordinator | Remote support, route readiness, relay response |
| Scout Director | Intel coverage and survey planning |
| Research Director | Technology focus and compute assignment |
| Battle Coordinator | Fleet doctrine and tactical automation |

### Planetary Attributes

| Attribute | Meaning |
| --- | --- |
| Resource Richness | Quantity and quality of extractable stockpiled resources |
| Energy Potential | Suitability for high-output power generation |
| Build Capacity | Number and scale of viable surface installations |
| Orbital Capacity | Number of useful orbital installation slots |
| Environmental Hazard | Ongoing wear, disruption, or defensive challenge |
| Strategic Position | Route control, map centrality, or staging value |

### Technology Branches

| Track | Focus | First level | Projects in competitive Full |
| --- | --- | ---: | ---: |
| Economy | Extraction, trade, travel, construction and repairs | 1 | 13 |
| Training | Model training, research speed and ascension | 2 | 12 |
| Inference | Surface and orbital output, agent throughput | 2 | 12 |
| Defense | Sensors, wear, repairs and incidents | 2 | 12 |
| Military | Unit support, production, flight, combat and strikes | 2 | 12 |

## 13. Balancing Framework

### Non-Negotiable Balance Goals

- Early-game throughput must be scarce enough that the player cannot fully automate everything.
- Expansion must usually increase long-term strength, but it must create defendable vulnerabilities.
- Capture should be the default profitable military outcome; destruction should be situational, not routine.
- The ascension path must be faster for focused players but vulnerable enough that military pressure can still stop it.
- Military-focused players must be able to win before a compute player becomes inevitable.
- Information denial should create uncertainty, not complete opacity.

### Tuning Principles

- Higher-tier infrastructure should be more efficient but more maintenance-sensitive.
- Wide empires should gain raw output but pay more in defense and network exposure.
- Tall empires should gain concentrated compute but present obvious raid targets.
- Agents should meaningfully increase operational scale, but never remove the underlying economic cost of what they manage.
- Strategic weapons should feel decisive, expensive, and reputationally extreme within the fiction.

### Values Intentionally Left Open for Later Tuning

- Exact yields by body type
- Exact travel times
- Exact training durations
- Exact baseline throughput upkeep per model tier
- Exact combat math
- Exact number of orbital slots and build slots
- Exact collapse countdown duration
- Exact ascension channel duration and threshold

The mechanics are locked in principle; the numbers are not.

## 14. Design Risks and Failure Modes

### Snowballing From Conquest

Risk: capturing enemy worlds could create unstoppable positive feedback.

Mitigations:

- Captured worlds transfer damaged, not pristine
- Pacification delays full output
- Relay and maintenance burden increase with empire size
- Outer expansion creates more attack surface

### Runaway Agent Automation

Risk: the optimal play becomes spawning agents for everything and removing meaningful decision-making.

Mitigations:

- Agents consume live throughput
- Agents only improve work inside role boundaries
- Agents cannot make irreversible strategic choices without approval
- Higher model tiers still face competing demands from training and research

### Opaque AI Behavior

Risk: players stop understanding why things happen because too much is delegated.

Mitigations:

- Agent roles are narrow and named
- Agent authority boundaries are explicit
- Critical actions remain manual by rule
- Failure and throttling are explained through visible system states

### Excessive Economic Complexity

Risk: the game becomes a spreadsheet about remote infrastructure rather than an RTS.

Mitigations:

- Keep the stockpiled resource set compact
- Use connected empire pools instead of fully manual shipping
- Make relay connection the main logistics abstraction
- Let agents handle local optimization rather than forcing repetitive micromanagement

### Stalled Endgames

Risk: players turtle, deny each other, and fail to close matches.

Mitigations:

- Ascension creates a forced-answer win condition
- Command collapse prevents irrelevant remnant survival
- Destruction exists as a high-cost denial option
- Key infrastructure concentration creates real decisive targets

## 15. Decisions Log and Deferred Questions

### Open Questions

- How much hidden information should remain on contested worlds outside direct sensor coverage?

### Resolved Decisions

- Starforge is a real-time strategy game set in one solar system.
- The player's core differentiator is a throughput-limited sovereign AI model.
- Players deploy agent templates during a match; they do not program agents during play.
- The strategic map shows all planetary body locations at the start, but not detailed characteristics.
- There are two primary victory paths: superintelligence and conquest.
- Throughput depends on both datacenter capacity and available energy.
- Relay connectivity determines whether remote locations contribute fully to empire-wide production and compute.
- Travel across the map always takes time.
- Capture and destruction are distinct military outcomes.
- Destroyed worlds are permanently removed from future production.
- Standard matches do not allow draws; the simulation always resolves to a single winner.
- Some neutral worlds may contain hazards or localized hostile remnants, but not full sovereign rivals.
- Starforge uses four playable model tiers; entering the fifth state ends the match immediately.
- Strategic warheads are gated by cost, tech, and production complexity rather than a separate escalation system.
- Dedicated anti-missile defenses can counter strategic warheads.
- Disconnected worlds lose access to advanced automation until relay connection is restored.
- Command nexus structures use a universal ruleset across controlled locations.
- The first full design artifact is one internal master reference document.

### Assumptions

- The baseline balance target is a competitive two-player match, even if the design may later support more players.
- Neutral locations do not begin with major sovereign factions, though some may contain hazards or limited hostile remnants.
- Resource shipping is abstracted through connected empire pools rather than modeled as manual cargo logistics.
- Orbital installations are as strategically important as surface holdings.
- The player always has some minimal ability to operate manually even without specialized agents.

### Deferred Topics

- Campaign structure and narrative framing
- Diplomacy and alliances
- Modding support
- Multiplayer networking model
- UI and player input model
- Save/load and replay rules
- Engine architecture and data schema
- AI implementation details for the local model runtime

## Closing Statement

Starforge is designed around a simple but strong strategic proposition: build the industrial and computational base of a solar-system empire faster than your opponent can disrupt it, then convert that advantage into either overwhelming conquest or irreversible superintelligence. Every major system in this document exists to reinforce that proposition.
