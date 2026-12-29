# Starforge interface audit

All seven follow-up findings are resolved. The checks below use disposable games on the local development server.

## Follow-up fixes

| Area | Verified behaviour |
| --- | --- |
| [Save replacement](../web/src/ui/StartScreen.tsx) · [Solo setup](http://localhost:5174/?state=solo-start&seed=Vaelora) | **New game** checks the destination ruleset even if Continue shows a different game. The prompt names the unfinished game and its elapsed time. **Keep save** has focus. Escape and cancellation leave Continue intact. **Replace save** rechecks the slot before starting. Completed games need no prompt. |
| [Forecasts](../web/src/ui/Forecast.tsx) · [Old survey](http://localhost:5174/?state=war-compose-stale) · [Unseen defences](http://localhost:5174/?state=tb-unknown) | The survey at 26:57 found zero orbital defence. The stage and action preview show a dated zero and the summary uses the same observation. Unseen forces read “unknown” with a survey option. No losses or numeric defence are inferred. |
| [Keyboard focus](../web/src/lib/treeRoute.ts) · [Cinder](http://localhost:5174/?state=mine-choice) | **Back to game**, Escape and browser Back restore focus to the control that opened the tree if it is still present. Choosing a different destination inside the tree leaves that destination in control. |
| [Tech tree](../web/src/ui/TechTree.tsx) | Setup, the model panel and the Research drawer all use **Tech tree**. The tooltip explains research, upgrades and prerequisites. Building links identify the installation and the tree. |
| [Result actions](../web/src/ui/Celebration.tsx) · [Solo](http://localhost:5174/?state=solo-won) · [Table](http://localhost:5174/?state=tb-won-model) | **View Vodavel** opens the final map, **Play another random system** starts another game with the remembered table, and **Return to setup** opens settings. Hosted games keep their separate viewing and exit controls. The buttons fit at 390, 596 and 1280 px. |
| [Event log](../web/src/ui/EventLog.tsx) · [Incoming fleet](http://localhost:5174/?state=war-incoming) | The accessible button name reads “26:41 Rival fleet approaching Spark.” The log adds an actor only if the rendered line needs one. Tests include possessives, folded reports and overlapping player names. |
| [Time and spelling](../web/src/lib/format.ts) · [Running projects](http://localhost:5174/?state=mind-parallel) | Research prices, progress, benefits, agent effects and combat summaries use game seconds and minutes. Compact countdowns retain short labels. The interface uses **Defence** throughout. Developer tools retain ticks and the protocol retains its existing identifiers. |

## Changes verified during the audit

| Surface | Check |
| --- | --- |
| [Star overview](../web/src/ui/WorldPanel.tsx#L1290) | Vaelora shows 14 bodies and seed 482 913. The star, habitable zone, planet focus, moons, spacing and orbit speed agree with setup. The largest unsigned 64-bit seed retains every digit. A hosted game keeps these details after leaving the lobby. Material rankings and yield indicators are gone from the overview. |
| [World and combat reports](../web/src/ui/Forecast.tsx#L98) | Stale observations show game time. A later public salvo can update interception without making an older garrison reading look fresh. A repeat survey describes which information it updates. Spark’s incoming fleet appears in the directory. |
| [Narrow windows](../web/src/styles/compact.css#L5) | The 596 px preview used to overlap the model and world panels and clip the menu. At 980 px and below, **System** opens the directory, **Model** opens the model and log, and the bell is always accessible during play. Following a repair opens the correct world. |
| [Notifications](../web/src/ui/NotificationTray.tsx#L11) · [Damaged worlds](http://localhost:5174/?state=damaged) | The bell counts pending repairs and queued orders. Open the tray, select Lumen and start its repair. The count falls from two to one without moving the world card. Escape closes the tray and keeps the selection. Removing the last waiting order from the tray updates the row on Cinder. |
| [Infrastructure](../web/src/ui/WorldPanel.tsx#L1006) · [Forces](../web/src/ui/War.tsx#L716) | At 1280 × 720, Helios’s datacenter measured 55 px before, during and after repair. Changing a mine and queueing an upgrade kept adjacent rows in place. Both unit entries stayed 97 px tall when changing quantity and ordering troops. Warhead construction used the same action space as the price. |
| [Model and log](../web/src/styles/hud.css#L44) · [Research](../web/src/ui/Mind.tsx#L237) | The log used to start at y=716 on a 720 px screen. It now starts at y=628. Starting Route Optimization in the [research drawer](http://localhost:5174/?state=mind-choices) kept the 111 px quote area and the tracks below it in place. |
| [Exchange](../web/src/ui/Exchange.tsx#L48) · [Table](http://localhost:5174/?state=tb-exchange) | The exchange button survives the hidden Stock label at 1280 px. Materials have spoken names. Opening the table dismisses the exchange. Escape closes either panel without deselecting the world. |

## Coverage and limits

The review combined source inspection, the [interface checklist](https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md), and browser checks across more than 40 isolated fixture states. It covered setup, saves, solo and multiplayer play, the map, world cards, mining, construction, research, combat, incidents, hosted lobbies, reconnects and results. Tests used disposable fixture saves. No live multiplayer session or personal save was needed.

The engine smoke test loads and advances all 116 fixtures. Browser checks sampled states and transitions, with 1280 × 720 as the primary density check. Explicit expansion, newly unlocked controls and selecting a different world can still reveal more content. Dense late-game details scroll inside their panel. A full screen-reader session and physical touch-device testing remain unverified.
