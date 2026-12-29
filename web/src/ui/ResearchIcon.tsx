import type { JSX } from "preact";
import { Glyph } from "./Glyph";

/**
 * Project emblems on a 24-unit grid. The board supplies the colour and bezel.
 * Keep the silhouettes distinct even in the compact overview.
 */
export const researchIcons: Readonly<Record<string, JSX.Element>> = {
  // Economy · exploration, extraction and industry
  economy_1: (
    <g>
      <path d="M3 6Q13-2 21 13Q14 6 3 6ZM10 7 2.5 18.5 5 20l7.8-12" />
      <path d="m17 13 4.5 2.5v4L17 22l-4.5-2.5v-4zM12.5 15.5 17 18l4.5-2.5M17 18v4" />
    </g>
  ),
  economy_2: (
    <g>
      <circle cx="4" cy="18" r="2" />
      <circle cx="20" cy="6" r="2" />
      <path d="M4 16V9a3 3 0 0 1 3-3h2m6 12h2a3 3 0 0 0 3-3v-2" />
      <path d="m8 15 7-6m-4 0h4v4" />
    </g>
  ),
  economy_2_alt: (
    <g>
      <path d="M3 12a9 9 0 0 1 11-8.8M3 12l-1.5-4M3 12l3.5-2M21 12a9 9 0 0 1-11 8.8M21 12l1.5 4M21 12l-3.5 2" />
      <path d="m6 16 5.7-5.7a4 4 0 0 1 4.8-5.1l-2.7 2.7 2.3 2.3 2.7-2.7a4 4 0 0 1-5.1 4.8L8 18a1.4 1.4 0 0 1-2-2Z" />
    </g>
  ),
  fast_surveys: (
    <g>
      <circle cx="9.5" cy="13.5" r="4.5" />
      <path d="M3 8c-5 11 6 19 14 7l2-4" />
      <path d="m15 8 6-6-.4 8-2.3-2Z" />
    </g>
  ),
  common_sorting: (
    <g>
      <path d="M11 4 3 19h16ZM2 12h5l4 2 4-2" />
      <path d="m15 12 6-5m-6 5h7m-7 0 6.5 3" />
    </g>
  ),
  economy_3: (
    <g>
      <path d="M2 3h6m8 0h6M5 3v3l4 2h6l4-2V3M12 8v2" />
      <path d="m12 10 6 3.3v5.4L12 22l-6-3.3v-5.4zM6 13.3l6 3.3 6-3.3M12 16.6V22" />
    </g>
  ),
  economy_3_alt: (
    <g>
      <path d="M12 3v18m-5 0h10M4 8l16-3" />
      <path d="m5 8-3.5 7h7L5 8Zm-3.5 7q3.5 5 7 0M19 5.2l-3.5 7h7l-3.5-7Zm-3.5 7q3.5 5 7 0" />
    </g>
  ),
  fast_claims: (
    <g>
      <circle cx="7" cy="16.5" r="4.5" />
      <path d="M7 12V3h6l-2 2 2 2H7M11 15l6-4" />
      <path d="m14 9 8-3-3 8-2-3zM15 19l5-2" />
    </g>
  ),
  volatile_sorting: (
    <g>
      <path d="M12 2C10 5 7.8 7 7.8 10a4.2 4.2 0 0 0 8.4 0C16.2 7 14 5 12 2Z" />
      <path d="M4 9v6l3 3h10l3-3V9M8 18v3m4-3v3m4-3v3M2 12h2m16 0h2" />
    </g>
  ),
  economy_4: (
    <g>
      <path d="M2 21v-3h9v3zM4 18l1-5m4 5-1.5-5M4.5 9.5 9 4m-1 6 4-3m1-1 5 4" />
      <circle cx="6" cy="11" r="2.5" />
      <circle cx="11.5" cy="4.5" r="2.5" />
      <path d="m18 10-3.5 3v4l1.5 1.5m2-8.5 3.5 3v4L20 18.5" />
    </g>
  ),
  economy_4_alt: (
    <g>
      <path d="M7 6q5-7 11 0m-4 0h4V2M21 10q4 9-6 11l2-3m-2 3 4 1M10 21Q0 20 3 10l-2 3m2-3 2 3" />
      <path d="m12 8 4 2.3V15l-4 2-4-2v-4.7zM8 10.3l4 2.2 4-2.2m-4 2.2V17" />
    </g>
  ),
  rare_sorting: (
    <g>
      <path d="M7 5 2 11l5 8 5-8zM2 11h10M7 5v14M15 12h2m-3-5 3-2m-3 12 3 2" />
      <circle cx="19" cy="4" r="1.6" />
      <circle cx="19" cy="20" r="1.6" />
      <circle cx="20" cy="12" r="2" />
    </g>
  ),
  salvage_crews: (
    <g>
      <path d="M2 5h5m10 0h5M4.5 5v4l3.5 2m11.5-6v4L16 11" />
      <rect x="8" y="5" width="8" height="10" rx="2" />
      <path d="M10 10h4m-2-2v4M8 14l-3 3 2 3m9-6 3 3-2 3m-5-2v4" />
    </g>
  ),

  // Training · measurements, experiments and model building
  training_2: (
    <g>
      <path d="M2 3h20v5H2zm4 0v2m4-2v2m4-2v2m4-2v2M3 8v7l3 3V8m9 0v10l3-3V8" />
      <circle cx="10.5" cy="16" r="2.7" />
    </g>
  ),
  training_2_alt: (
    <g>
      <path d="M12 2v10M8.5 8.5 12 12l3.5-3.5" />
      <path d="m6.5 10-4 2L12 17l9.5-5-4-2M3 16.5l9 5 9-5" />
    </g>
  ),
  batch_packing: (
    <g>
      <path d="M2 12v9h20V10M5 18V8h5v5h9v5zm0-5h5v5m4.5-5v5" />
      <rect x="14" y="3" width="5" height="5" rx=".5" />
    </g>
  ),
  sample_reuse: (
    <g>
      <path d="M4 11A8 8 0 0 1 19 7m0-4v4h-4M20 13a8 8 0 0 1-15 4m0 4v-4h4" />
      <path d="M9 7h6m-5 0v8a2 2 0 0 0 4 0V7m-4 5h4" />
    </g>
  ),
  training_3: (
    <g>
      <path d="M12 12Q8 9 2.5 9v10Q8 19 12 22q4-3 9.5-3V9Q16 9 12 12v10" />
      <path d="M8 6v1m4-3v4m4-6v4" />
    </g>
  ),
  training_3_alt: (
    <g>
      <path d="M6 3h8m-6 0v7L2.8 19a1.6 1.6 0 0 0 1.4 2.4h11.6a1.6 1.6 0 0 0 1.4-2.4L12 10V3M6 14h8m-6 4h.1" />
      <path d="m19 5 1 3 2.5 1-2.5 1-1 3-1-3-2.5-1L18 8z" />
    </g>
  ),
  parallel_labs: (
    <g>
      <path d="M3 3h8m2 0h8M4.5 3v14a2.5 2.5 0 0 0 5 0V3m5 0v14a2.5 2.5 0 0 0 5 0V3" />
      <path d="M4.5 10h5m5 3h5M2 15h20" />
    </g>
  ),
  research_cache: (
    <g>
      <ellipse cx="10.5" cy="5" rx="7.5" ry="2.7" />
      <path d="M3 5v13c0 2 5 3 9 2.5M3 11q2 2.5 9 2M18 5v3" />
      <path d="M15 11h6v10l-3-2-3 2z" />
    </g>
  ),
  training_4: (
    <g>
      <path d="M2 3h20l-8 8v2h-4v-2zM7 8h10" />
      <path d="M12 16c-1 1.4-2.3 2.5-2.3 3.7a2.3 2.3 0 0 0 4.6 0C14.3 18.5 13 17.4 12 16Z" />
    </g>
  ),
  training_4_alt: (
    <g>
      <rect x="7" y="3" width="14" height="14" rx="1.8" />
      <path d="m10.5 10 2.5 2.5L17.8 7M3 7v12q0 2 2 2h12" />
    </g>
  ),
  tensor_streaming: (
    <g>
      <path d="M2 7h6m-5 5h3m-4 5h2M12 5h5l-5 14H7zm5 0h5l-5 14h-5M9.5 12h10" />
    </g>
  ),
  final_validation: (
    <g>
      <path d="m2 7 5 5-5 5m6-10 5 5-5 5m6-1 2.5 2.5L22 10" />
    </g>
  ),

  // Inference · circuits, optics and power
  inference_2: (
    <g>
      <path d="m14 2-8 12h5l-1 8 8-12h-5zM3 10V5h4m14 9v5h-4" />
      <circle cx="3" cy="12" r="1.5" />
      <circle cx="21" cy="12" r="1.5" />
    </g>
  ),
  inference_2_alt: (
    <g>
      <rect x="4" y="5" width="12" height="14" rx="1.4" />
      <path d="M8 2v3m4-3v3M8 19v3m4-3v3M2 9h2m-2 6h2m6-6H8v6h2m2-3h10m-3-3 3 3-3 3" />
    </g>
  ),
  optimizer_cache: (
    <g>
      <circle cx="5.5" cy="6" r="3" />
      <circle cx="5.5" cy="18" r="3" />
      <path d="m8 8 13 11M8 16 21 5" />
      <path d="M18 2v3m0 5v4m0 5v3" stroke-dasharray="1 2" />
    </g>
  ),
  solar_tracking: (
    <g>
      <circle cx="6.5" cy="6.5" r="2.5" />
      <path d="M6.5 1.5V2m0 9v.5M1.5 6.5H2m9 0h.5M15 3q4 0 6 5l-3-1m3 1V5" />
      <path d="m4 16 11-7 5 3-11 7zm5.5-3.5 5 3M12 17l2 4m-4 0h9" />
    </g>
  ),
  inference_3: (
    <g>
      <path d="M8 6q-3.5 1.5-6 6 2 4 6 6M16 6q3.5 1.5 6 6-2 4-6 6" />
      <path d="M14 2 7 13h5l-2 9 7-12h-5z" />
    </g>
  ),
  inference_3_alt: (
    <g>
      <circle cx="12" cy="12" r="7.5" />
      <ellipse cx="12" cy="12" rx="3" ry="7.5" />
      <path d="M2 14c-3 7 7 4 13 1s9-9 5-9M5 10h14" />
    </g>
  ),
  tensor_relays: (
    <g>
      <path d="M4 5a9 9 0 0 0 14 14zM10 12l4-4M9 18l-2 3m-3 0h8" />
      <path d="M14 6a4 4 0 0 1 4 4m-4-8a8 8 0 0 1 8 8" />
    </g>
  ),
  cryogenic_cooling: (
    <g>
      <path d="M12 2v20M9 4l3 3 3-3m-6 16 3-3 3 3" />
      <path d="M3.3 7l17.4 10M3.5 10.5l4-1-1-4m14 8-4 1 1 4" />
      <path d="M3.3 17 20.7 7M3.5 13.5l4 1-1 4m14-8-4-1 1-4" />
    </g>
  ),
  inference_4: (
    <g>
      <path d="M2 12h5c5 0 3-7 8-7h6m-3-3 3 3-3 3" />
      <path d="M7 12h14M7 12c5 0 3 7 8 7h6" stroke-dasharray="2 3" />
      <path d="m19 10 2 2-2 2m0 3 2 2-2 2" />
    </g>
  ),
  inference_4_alt: (
    <g>
      <path d="M4 14V9h16v5M12 6v7M9 2h6v4H9z" />
      <circle cx="4" cy="17" r="2" />
      <circle cx="20" cy="17" r="2" />
      <path d="m12 13 4 4-4 4-4-4z" />
    </g>
  ),
  flagship_clusters: (
    <g>
      <path d="M2 20h20M3 20V10h4m14 10V10h-4m-9 10V9h8v11m-5-7h2m-2 3h2" />
      <path d="m9 3 3 3 3-3m-3 3V2" />
    </g>
  ),
  geothermal_routing: (
    <g>
      <path d="m2 13 6-4 4 2 4-2 6 4M3 18h5v-4m13 4h-5v-4M12 21v-6m-2 2 2-2 2 2" />
      <path d="M9 6C6 4 11 4 9 2m6 4c-3-2 2-2 0-4" />
    </g>
  ),

  // Defense · observation, protection and recovery
  defense_2: (
    <g>
      <path d="M3 6a13 13 0 0 1 18 0M6 9a9 9 0 0 1 12 0" />
      <circle cx="12" cy="13" r="2.6" />
      <path d="m10 15-5 5m9-5 5 5M2 20h6m8 0h6" />
    </g>
  ),
  defense_2_alt: (
    <g>
      <path d="M4 20a4 4 0 0 1 0-6L14 4a4.24 4.24 0 0 1 6 6L10 20a4 4 0 0 1-6 0Z" />
      <path d="m7 11 6 6m-2-10 6 6M7 17h.1M17 7h.1M3 6h4M5 4v4" />
    </g>
  ),
  home_watch: (
    <g>
      <path d="M13 3a9 9 0 1 0 8 8m-9-4a5 5 0 1 0 5 5M12 12l6-6" />
      <circle cx="19" cy="5" r="1.7" />
    </g>
  ),
  hardened_bunkers: (
    <g>
      <path d="M2 20h20M3 20l2-9h14l2 9M3 11l3-5h12l3 5zM7 15h10M7 6V3h6v3" />
    </g>
  ),
  defense_3: (
    <g>
      <path d="M2 17h5l2-4 3 8 2-4h8M4 13 10 3h4l6 10M12 7v3m0 3h.01" />
    </g>
  ),
  defense_3_alt: (
    <g>
      <path d="M2 21 5 10l3 11m-5-4h4m9 4 3-11 3 11m-5-4h4" />
      <path d="M4 6Q12 0 20 6m-4 .5 4-.5-.5-4M9 12h6m-2-2 2 2-2 2" />
    </g>
  ),
  lattice_sensors: (
    <g>
      <path d="m12 7-9 13h18zM7.5 13.5h9L12 20z" />
      <path d="M7 4q5-4 10 0M4 7q-3 3-2 7m18-7q3 3 2 7" />
    </g>
  ),
  hot_standby: (
    <g>
      <path d="M12 2v9m-5-6a9 9 0 1 0 10 0" />
      <path d="M7 14h2l1.5-2 2.5 5 1.5-3H17" />
    </g>
  ),
  defense_4: (
    <g>
      <path d="M12 2 3 5v5q0 8 9 12 9-4 9-12V5z" />
      <path d="M6 11q6-7 12 0-6 7-12 0Z" />
      <circle cx="12" cy="11" r="1.2" />
    </g>
  ),
  defense_4_alt: (
    <g>
      <path d="M20 8a8.8 8.8 0 1 0 .5 7M20 3v5h-5" />
      <path d="M8 12h8m-4-4v8" />
    </g>
  ),
  incident_buffer: (
    <g>
      <path d="M2 14h4m12 0h4M9 13l6-6" />
      <circle cx="7.5" cy="14" r="1.5" />
      <circle cx="16.5" cy="14" r="1.5" />
      <path d="M7 3H3v6m14-6h4v6M3 18v3h4m10 0h4v-3" />
    </g>
  ),
  spare_parts: (
    <g>
      <path d="M3 12v9h18v-9M2 11h20v4H2zM8 11 6 7l3-5h6l3 5-2 4M10 18h4" />
      <circle cx="12" cy="7" r="1.8" />
    </g>
  ),

  // Military · formations, factories and ordnance
  military_2: (
    <g>
      <path d="m2 8 8 4-8 4 1.5-4zM22 8l-8 4 8 4-1.5-4z" />
      <path d="M5 5q7-5 13 0m-4 1 4-1-1-3M19 19q-7 5-13 0m4-1-4 1 1 3" />
    </g>
  ),
  military_2_alt: (
    <g>
      <path d="m12 2 3 3-3 3-3-3zM12 8v3m-6 1v-1h12v1" />
      <path d="m2 17 4-3 4 3m-8 4 4-3 4 3m4-4 4-3 4 3m-8 4 4-3 4 3" />
    </g>
  ),
  escort_drives: (
    <g>
      <path d="m12 2 4 13-4-2-4 2zM12 16v5" />
      <path d="M6 8 2 17l3-1 1.5 1m-2 2v2M18 8l4 9-3-1-1.5 1m2 2v2" />
    </g>
  ),
  troop_drills: (
    <g>
      <path d="M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5" />
      <path d="m6 12 6-5 6 5M6 17l6-5 6 5" />
    </g>
  ),
  military_3: (
    <g>
      <path d="M8.5 18v-8C8.5 6 10 4 12 2c2 2 3.5 4 3.5 8v8zm0-9h7" />
      <path d="m8.5 13-4 4v4l4-3m7-5 4 4v4l-4-3M10 21h4" />
    </g>
  ),
  military_3_alt: (
    <g>
      <path d="m3 5 3 3-3 3m5-6 3 3-3 3m6-7h6v8h-6z" />
      <rect x="2" y="15" width="20" height="5" rx="2.5" />
      <path d="M6 17.5h.1m5.9 0h.1m5.9 0h.1" />
    </g>
  ),
  ship_assembly: (
    <g>
      <path d="M2 6l5 3v6l-5 3 1.5-6zm8 1h4v10h-4zM17 7l5 5-5 5z" />
    </g>
  ),
  raid_drives: (
    <g>
      <path d="M7 3h10l-2 4H9zM9 7l-4 5h14l-4-5" />
      <path d="M8 15q0 3 4 7 4-4 4-7m-4 0v3M4 15l1 2m15-2-1 2" />
    </g>
  ),
  military_4: (
    <g>
      <path d="M14 5 22 2l-3 8-1-4zM7 12l8-3-3 8-1-4zM6 6l5-3-1 5zM16 18l5-3-1 5z" />
      <path d="m3 21 4-4m-5-1 2-2m4 8 2-2" />
    </g>
  ),
  military_4_alt: (
    <g>
      <path d="M9 15V9q0-4 3-7 3 3 3 7v6zm0-6h6M7 21h10M12 15v6" />
      <path d="M5 9H2v7h3m14-7h3v7h-3M2 12.5h4m12 0h4" />
    </g>
  ),
  siege_drives: (
    <g>
      <path d="M8 12l5-5q3-3 9-4-1 6-4 9l-5 5zM14 6l5 5" />
      <path d="M12 8H7L3 12h5m9 1v5l-4 4v-5M9 16l-5 5M6 15l-4 4m8 0-3 3" />
    </g>
  ),
  forward_bases: (
    <g>
      <path d="M12 12V2l8 2.5L12 7M3 21v-9h4V9h2v3h6V9h2v3h4v9z" />
      <path d="M10 21v-5h4v5M6 16h.1m11.9 0h.1" />
    </g>
  ),
};

export function ResearchIcon({ id, size = 24 }: { id: string; size?: number }) {
  if (!Object.hasOwn(researchIcons, id)) return <Glyph name="research" size={size} />;
  return (
    <svg
      class="glyph research-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.55"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {researchIcons[id]}
    </svg>
  );
}
