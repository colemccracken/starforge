/**
 * GLSL for the globe. Two programs:
 *
 *  - bake: paints a world's static surface (albedo + height, and a mask
 *    texture: glow, ore, water, cloud/dust) into a pair of cube maps once,
 *    from the seed and the known traits. Expensive noise runs here.
 *  - globe: per frame, a sphere impostor per world that samples those maps
 *    and adds what moves: light, rotation, clouds, industry, hazards, the
 *    graticule, the limb, the rim, grain and the obscured/scan looks.
 *
 * Coordinates: view space has y up and z towards the viewer; body space has
 * y as the spin axis.
 */

/** Palette slots shared by both programs (see world/palette.ts). */
export const PAL = {
  NIGHT: 0,
  IVORY: 1,
  ATMO: 2,
  OCEAN: 3,
  OCEAN_DEEP: 4,
  LAND: 5,
  DESERT: 6,
  HIGHLAND: 7,
  FROST: 8,
  CLOUD: 9,
  BARREN: 10,
  DUST: 11,
  VOLCANIC: 12,
  EMBER: 13,
  ICE: 14,
  CREVASSE: 15,
  MOON: 16,
  ROCK: 17,
  GIANT: 18,
  ORE: 19,
  AURORA: 20,
  REMNANT: 21,
  SHIMMER: 22,
  ENERGY: 23,
  CAPACITY: 24,
  EMPIRE: 25,
  SUN: 26,
  OBSCURE: 27,
  ALERT: 28,
  SCAR: 29,
  RARE: 30,
} as const;
export const PAL_SIZE = 31;

const PAL_DEFS = Object.entries(PAL)
  .map(([k, v]) => `#define P_${k} ${v}`)
  .join("\n");

const COMMON = /* glsl */ `
precision highp float;
precision highp int;
#define PI 3.14159265
${PAL_DEFS}
uniform vec3 u_pal[${PAL_SIZE}];
uniform uint u_seed;

uvec3 pcg3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}

vec3 g3(ivec3 c, uint salt) {
  uvec3 h = pcg3(uvec3(c + 8192) ^ uvec3(salt, salt * 0x9E37u + 7u, salt * 0x85EBu + 13u));
  return vec3(h & 0xFFFFu) * (1.0 / 32767.5) - 1.0;
}

float hash31(ivec3 c, uint salt) {
  uvec3 h = pcg3(uvec3(c + 8192) ^ uvec3(salt * 0x27D4u + 3u, salt, salt * 0x1657u + 5u));
  return float(h.x & 0xFFFFFFu) / 16777215.0;
}

// Gradient noise, roughly in [-1, 1].
float gnoise(vec3 p, uint salt) {
  vec3 fi = floor(p);
  vec3 f = p - fi;
  ivec3 c = ivec3(fi);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = dot(g3(c, salt), f);
  float n100 = dot(g3(c + ivec3(1, 0, 0), salt), f - vec3(1.0, 0.0, 0.0));
  float n010 = dot(g3(c + ivec3(0, 1, 0), salt), f - vec3(0.0, 1.0, 0.0));
  float n110 = dot(g3(c + ivec3(1, 1, 0), salt), f - vec3(1.0, 1.0, 0.0));
  float n001 = dot(g3(c + ivec3(0, 0, 1), salt), f - vec3(0.0, 0.0, 1.0));
  float n101 = dot(g3(c + ivec3(1, 0, 1), salt), f - vec3(1.0, 0.0, 1.0));
  float n011 = dot(g3(c + ivec3(0, 1, 1), salt), f - vec3(0.0, 1.0, 1.0));
  float n111 = dot(g3(c + ivec3(1, 1, 1), salt), f - vec3(1.0, 1.0, 1.0));
  return 1.25 * mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y), mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}

float fbm(vec3 p, int oct, uint salt) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 9; i++) {
    if (i >= oct) break;
    s += a * gnoise(p, salt + uint(i) * 131u);
    n += a;
    a *= 0.5;
    p = p * 2.03 + vec3(19.1, 7.3, 3.7);
  }
  return s / n;
}

// Ridges near 1 along the zero set of the noise.
float ridged(vec3 p, int oct, uint salt) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 9; i++) {
    if (i >= oct) break;
    float r = 1.0 - abs(gnoise(p, salt + uint(i) * 173u));
    s += a * r * r;
    n += a;
    a *= 0.5;
    p = p * 2.07 + vec3(5.3, 1.9, 11.7);
  }
  return s / n;
}

vec3 pal(int i) { return u_pal[i]; }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
`;

export const BAKE_VS = /* glsl */ `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

export const BAKE_FS = /* glsl */ `#version 300 es
${COMMON}
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
uniform int u_face;
uniform float u_size;
uniform int u_cls;
uniform vec4 u_tr;      // ore, energy, rugged, hazard
uniform float u_sea;
uniform float u_variant;
uniform vec4 u_storm;   // body dir xyz, size
uniform int u_nsite;
uniform vec3 u_siteDir[8];

vec3 faceDir(vec2 uv) {
  if (u_face == 0) return vec3(1.0, -uv.y, -uv.x);
  if (u_face == 1) return vec3(-1.0, -uv.y, uv.x);
  if (u_face == 2) return vec3(uv.x, 1.0, uv.y);
  if (u_face == 3) return vec3(uv.x, -1.0, -uv.y);
  if (u_face == 4) return vec3(uv.x, -uv.y, 1.0);
  return vec3(-uv.x, -uv.y, -1.0);
}

vec3 seedDir(uint k) {
  uvec3 h = pcg3(uvec3(u_seed, k, k * 7u + 1u));
  vec3 r = vec3(h & 0xFFFFu) / 32767.5 - 1.0;
  return normalize(r + vec3(0.0001));
}

// Rotate p about unit axis c by an angle that falls off with distance: a cyclone.
vec3 swirl(vec3 p, vec3 c, float k, float r) {
  float d = acos(clamp(dot(p, c), -1.0, 1.0));
  float a = k * exp(-d * d / (r * r));
  return p * cos(a) + cross(c, p) * sin(a) + c * dot(c, p) * (1.0 - cos(a));
}

// Impact craters on a 3D lattice cut by the sphere: bowls below 0, rims above.
float craters(vec3 p, float freq, uint salt, float density) {
  p *= freq;
  vec3 fi = floor(p);
  vec3 f = p - fi;
  ivec3 c = ivec3(fi);
  float h = 0.0;
  for (int x = -1; x <= 1; x++)
  for (int y = -1; y <= 1; y++)
  for (int z = -1; z <= 1; z++) {
    ivec3 cc = c + ivec3(x, y, z);
    uvec3 hh = pcg3(uvec3(cc + 8192) ^ uvec3(salt, salt * 3u + 1u, salt * 7u + 2u));
    vec3 rnd = vec3(hh & 0xFFFFu) / 65535.0;
    float keep = float((hh.x >> 16u) & 0xFFFFu) / 65535.0;
    if (keep > density) continue;
    vec3 pt = vec3(float(x), float(y), float(z)) + rnd;
    float rad = 0.18 + 0.3 * float((hh.y >> 16u) & 0xFFFFu) / 65535.0;
    float d = length(f - pt) / rad;
    if (d < 1.6) {
      float bowl = d < 1.0 ? (d * d - 1.0) * 0.7 : 0.0;
      float rim = 0.45 * exp(-pow((d - 1.0) * 4.5, 2.0));
      h += bowl + rim;
    }
  }
  return h;
}

float orePatches(vec3 s, uint salt) {
  float patchy = smoothstep(0.06, 0.3, fbm(s * 3.6 + 9.0, 5, salt));
  float vein = pow(ridged(s * 6.5, 4, salt + 9u), 6.0);
  return clamp(patchy * 0.65 + vein * (0.35 + patchy) * 0.9, 0.0, 1.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_size * 2.0 - 1.0;
  vec3 s = normalize(faceDir(uv));
  float ore = u_tr.x, energy = u_tr.y, rug = u_tr.z;
  uint S = u_seed;
  vec3 alb = vec3(0.5);
  float height = 0.5;
  float glow = 0.0, oreM = 0.0, water = 0.0, cloud = 0.0;

  if (u_cls == 0) {
    // ---- habitable: oceans, land, ice caps, cloud
    vec3 q = s * (1.05 + 0.75 * rug);
    vec3 w = vec3(fbm(q + 3.1, 3, S + 11u), fbm(q + 7.7, 3, S + 23u), fbm(q + 1.3, 3, S + 37u));
    float h = fbm(q + w * (0.45 + 0.35 * rug), 9, S + 41u);
    for (int i = 0; i < 8; i++) {
      if (i >= u_nsite) break;
      float cd = dot(s, u_siteDir[i]);
      h += 0.16 * smoothstep(0.93, 0.995, cd);
    }
    float land = smoothstep(u_sea - 0.004, u_sea + 0.004, h);
    float elev = max(h - u_sea, 0.0);
    float mtn = ridged(s * (2.4 + 2.2 * rug), 7, S + 53u);
    mtn = mtn * mtn * mtn * (0.25 + rug);
    float fine = fbm(s * 22.0, 4, S + 57u);
    float relief = elev * 1.25 + mtn * smoothstep(0.0, 0.06, elev) * 0.9 + fine * 0.05 * smoothstep(0.0, 0.03, elev);
    float moist = fbm(s * 2.1 + 5.0, 5, S + 61u) + (1.0 - abs(s.y)) * 0.22 - 0.04 + fine * 0.08;
    vec3 lowland = mix(pal(P_DESERT), pal(P_LAND), smoothstep(-0.16, 0.16, moist));
    vec3 landC = mix(lowland, pal(P_HIGHLAND), smoothstep(0.22, 0.55, relief));
    landC *= 0.93 + 0.14 * fine;
    landC = mix(landC, pal(P_FROST) * 0.9, smoothstep(0.7, 0.92, relief));
    vec3 sea = mix(pal(P_OCEAN_DEEP), pal(P_OCEAN), smoothstep(-0.3, u_sea, h));
    sea = mix(sea, mix(pal(P_OCEAN), pal(P_LAND), 0.3), smoothstep(u_sea - 0.035, u_sea, h) * 0.45);
    alb = mix(sea, landC, land);
    // polar ice: a ragged edge that reaches further over land than over sea
    float capEdge = 0.8 - 0.11 * fbm(s * 2.6 + 1.7, 4, S + 71u) - 0.05 * land;
    float capQ = abs(s.y) + 0.035 * fbm(s * 11.0, 3, S + 73u);
    float cap = smoothstep(capEdge, capEdge + 0.05, capQ);
    vec3 ice = mix(pal(P_FROST) * 0.95, mix(pal(P_ICE), pal(P_FROST), 0.5), 0.5 + 0.5 * fbm(s * 6.0, 3, S + 75u));
    alb = mix(alb, ice, cap * 0.92);
    oreM = ore * land * (1.0 - cap) * orePatches(s, S + 81u);
    alb = mix(alb, pal(P_ORE), oreM * 0.8);
    // coasts are gentle: the relief rises from the shore, the sea is flat
    height = 0.45 + land * 0.015 + clamp(relief, 0.0, 1.0) * 0.5 * land + cap * 0.03;
    water = (1.0 - land) * (1.0 - cap);
    // cloud, with cyclones when the world is energetic
    vec3 c = s;
    for (int k = 0; k < 3; k++) {
      vec3 cc = seedDir(uint(k) + 5u);
      float on = step(float(k), energy * 2.6);
      c = swirl(c, cc, on * (2.6 + energy * 1.8) * (k == 1 ? -1.0 : 1.0), 0.32);
    }
    vec3 cq = c * 2.2;
    vec3 cw = vec3(fbm(cq * 0.6, 3, S + 91u), fbm(cq * 0.6 + 4.0, 3, S + 97u), fbm(cq * 0.6 + 8.0, 3, S + 101u));
    float cl = fbm(cq + cw * 1.3, 6, S + 107u);
    float belts = 0.5 + 0.5 * cos(asin(clamp(s.y, -1.0, 1.0)) * 6.0);
    cloud = smoothstep(0.06 - 0.12 * energy, 0.5, cl + belts * 0.12) * (0.5 + 0.35 * energy);
  } else if (u_cls == 1 || u_cls == 4 || u_cls == 6) {
    // ---- barren, moon, rock: dust plains, maria, craters
    float base = fbm(s * 2.0, 6, S + 11u);
    float plains = smoothstep(0.0, 0.3, fbm(s * 1.15 + 4.0, 4, S + 17u)) * (1.15 - rug);
    float dens = 0.3 + 0.55 * rug;
    float cr = craters(s, 3.2, S + 21u, dens * 0.7) + craters(s, 7.5, S + 29u, dens) * 0.6 + craters(s, 17.0, S + 31u, dens) * 0.35;
    cr *= 1.0 - clamp(plains, 0.0, 1.0) * 0.75;
    float ridges = pow(ridged(s * 3.2, 5, S + 37u), 4.0) * rug;
    vec3 tone = u_cls == 1 ? pal(P_BARREN) : u_cls == 4 ? pal(P_MOON) : pal(P_ROCK);
    vec3 hi = u_cls == 1 ? pal(P_DUST) : tone * 1.12;
    alb = mix(tone * 0.72, hi, smoothstep(-0.35, 0.45, base));
    alb = mix(alb, tone * (u_cls == 4 ? 0.5 : 0.62), clamp(plains, 0.0, 1.0) * (u_cls == 4 ? 0.75 : 0.35));
    alb *= 0.92 + 0.14 * clamp(cr, -1.0, 1.0);
    alb *= 0.86 + 0.28 * energy;
    height = 0.5 + 0.16 * cr + 0.22 * ridges + 0.1 * base;
    oreM = ore * orePatches(s, S + 41u);
    alb = mix(alb, pal(P_ORE), oreM * 0.75);
    cloud = smoothstep(0.0, 0.55, fbm(s * 2.4 + 2.0, 5, S + 51u)); // dust field (used only with hazard)
    water = 0.5 + 0.5 * fbm(s * 1.3, 3, S + 61u); // rock silhouette lumps
  } else if (u_cls == 2) {
    // ---- volcanic: dark crust, fissures, lava lakes
    float base = fbm(s * 2.4, 6, S + 11u);
    vec3 crust = mix(pal(P_VOLCANIC) * 0.7, pal(P_VOLCANIC) * 1.65, smoothstep(-0.4, 0.5, base));
    float fiss = ridged(s * (2.0 + 2.4 * rug), 6, S + 19u);
    float line = smoothstep(0.84 - 0.05 * energy, 0.965, fiss);
    float lakes = smoothstep(0.38, 0.52, fbm(s * 1.5 + 3.0, 4, S + 29u)) * 0.85;
    glow = max(line, lakes) * (0.4 + 0.6 * energy);
    alb = mix(crust, pal(P_EMBER) * 0.5, glow * 0.55);
    height = 0.5 + 0.25 * base - 0.18 * line;
    oreM = ore * orePatches(s, S + 41u) * (1.0 - glow);
    alb = mix(alb, pal(P_ORE) * 0.8, oreM * 0.7);
    cloud = smoothstep(0.05, 0.6, fbm(s * 2.2 + 1.0, 5, S + 51u)); // ash (hazard only)
  } else if (u_cls == 3) {
    // ---- ice: pale sheets, blue crevasses
    float base = fbm(s * 2.0, 6, S + 11u);
    vec3 sheet = mix(pal(P_ICE) * vec3(0.84, 0.95, 1.04), pal(P_FROST) * 0.97, smoothstep(-0.2, 0.7, base));
    float crev = ridged(s * (2.2 + 3.4 * rug), 4, S + 19u);
    float line = smoothstep(0.8, 0.95, crev) * (0.5 + 0.5 * smoothstep(-0.2, 0.3, fbm(s * 1.7, 3, S + 21u)));
    float lin2 = smoothstep(0.93, 0.99, ridged(vec3(s.x * 1.4, s.y * 5.0, s.z * 1.4), 4, S + 23u)) * (0.3 + rug);
    float cr = max(line, lin2);
    alb = mix(sheet, pal(P_CREVASSE), cr * 0.85);
    glow = cr * energy;
    height = 0.5 + 0.18 * base - 0.22 * cr;
    oreM = ore * orePatches(s, S + 41u);
    alb = mix(alb, mix(pal(P_ORE), pal(P_ICE), 0.35), oreM * 0.6);
    cloud = smoothstep(0.25, 0.75, fbm(s * 2.0 + 6.0, 5, S + 51u)) * 0.35;
  } else {
    // ---- gas giant: bands and a great storm
    vec3 tint = pal(P_GIANT);
    float lat = s.y;
    float turb = 0.02 + 0.08 * rug;
    float warp = fbm(vec3(s.x * 2.2, s.y * 9.0, s.z * 2.2), 5, S + 11u);
    float y = lat + turb * warp + 0.015 * fbm(s * 7.0, 4, S + 17u);
    float freq = 13.0 + 6.0 * u_variant;
    float bands = 0.5 + 0.5 * sin(y * freq + u_variant * 6.283);
    float fine = 0.5 + 0.5 * sin(y * freq * 2.9 + warp * 3.0);
    vec3 lightC = mix(tint, vec3(1.0, 0.98, 0.94), 0.32);
    // dark belts lean away from the zones' hue, so the bands read as colour as well as tone
    vec3 darkC = tint * 0.62 * mix(vec3(1.0), normalize(tint + 0.25) * 1.6, 0.35);
    vec3 accent = mix(tint, pal(P_DUST), 0.45);
    alb = mix(darkC, lightC, bands * 0.72 + fine * 0.2);
    alb = mix(alb, accent, smoothstep(0.55, 0.9, fine) * (1.0 - bands) * 0.35);
    alb = mix(alb, darkC * 0.85, smoothstep(0.78, 0.97, abs(lat)));
    float oreBand = ore * exp(-pow((y - (u_variant - 0.5) * 0.8) * 9.0, 2.0));
    oreM = oreBand;
    alb = mix(alb, pal(P_ORE), oreBand * 0.55);
    // storm: an oval vortex in local tangent coordinates
    vec3 c = normalize(u_storm.xyz);
    vec3 e1 = normalize(cross(vec3(0.0, 1.0, 0.0), c) + vec3(0.0001));
    vec3 e2 = cross(c, e1);
    vec2 lp = vec2(dot(s, e1), dot(s, e2)) / u_storm.w;
    float sd = length(vec2(lp.x * 0.55, lp.y));
    if (dot(s, c) > 0.0 && sd < 1.6) {
      float ang = atan(lp.y, lp.x);
      float spiral = 0.5 + 0.5 * sin(ang * 2.0 + sd * 9.0);
      float core = smoothstep(1.0, 0.0, sd);
      float rim = exp(-pow((sd - 1.0) * 5.0, 2.0));
      vec3 stormC = mix(tint * 1.15, vec3(0.95, 0.9, 0.84), 0.25);
      alb = mix(alb, mix(stormC, stormC * 0.85, spiral), core * 0.85);
      alb = mix(alb, darkC * 0.9, rim * 0.6);
    }
    height = 0.5 + 0.04 * bands;
  }
  o0 = vec4(clamp(alb, 0.0, 1.0), clamp(height, 0.0, 1.0));
  o1 = vec4(clamp(glow, 0.0, 1.0), clamp(oreM, 0.0, 1.0), clamp(water, 0.0, 1.0), clamp(cloud, 0.0, 1.0));
}
`;

export const GLOBE_VS = /* glsl */ `#version 300 es
in vec2 a_pos;
uniform vec2 u_view;    // drawing buffer size, device px
uniform vec2 u_center;  // device px, y up
uniform float u_extent; // half size of the quad, device px
void main() {
  vec2 px = u_center + a_pos * u_extent;
  gl_Position = vec4(px / u_view * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const GLOBE_FS = /* glsl */ `#version 300 es
${COMMON}
out vec4 o;
uniform vec2 u_center;
uniform float u_radius;     // device px
uniform float u_dpr;
uniform int u_cls;
uniform mat3 u_m;           // view -> body (turning with the surface)
uniform mat3 u_mc;          // view -> cloud/dust layer
uniform mat3 u_mi;          // view -> body, not turning (aurora)
uniform vec3 u_light;       // view space
uniform vec2 u_sun2;        // sunward direction on screen (y up)
uniform samplerCube u_ta;
uniform samplerCube u_tb;
uniform float u_ready;      // surface maps baked
uniform vec4 u_tr;          // ore, energy, rugged, hazard
uniform float u_remnant;
uniform float u_known;
uniform float u_alpha;
uniform float u_scan;       // 0..1 survey develop (1 when done)
uniform float u_fade;       // 1: cross-fade instead of sweep (reduced motion)
uniform float u_time;       // sim time
uniform float u_wall;       // wall time, seconds (frozen under reduced motion)
uniform float u_atmo;
uniform int u_nsite;
uniform vec4 u_site[8];     // body dir xyz, kind
uniform vec4 u_siteB[8];    // level, intensity, radius (rad), unused
uniform vec4 u_ring;        // inner, outer, density, gap
uniform vec3 u_ringN;       // ring plane normal, view space
uniform int u_nrock;
uniform vec4 u_rock[6];     // centre xyz (globe radii, y up), size
uniform mat3 u_rockM[6];    // view -> rock
uniform float u_rockLump[6];
uniform float u_texel;      // angular size of one baked texel (radians)
uniform float u_bump;       // relief strength
// The contract's singular Site (not the player's industry, which is u_site above).
uniform vec4 u_sing;        // kind (0 none, 1 dormant array, 2 deep vein, 3 tidal furnace), glow, lit, radius (rad)
uniform vec3 u_singDir;     // body space: the feature's centre, or the furnace band's pole
uniform vec3 u_singCol;     // array: the colour its halls light in
uniform float u_singCell;   // array: lattice spacing (rad)
uniform vec4 u_held;        // a world someone else holds: light colour, strength (0 = none)

float hash2(vec2 p) {
  uvec3 h = pcg3(uvec3(uvec2(ivec2(p) + 65536), 91u));
  return float(h.x & 0xFFFFFFu) / 16777215.0;
}

// How much of the true surface shows at d (0 = telescope image).
float revealMix(vec2 d) {
  if (u_known < 0.5 || u_ready < 0.5) return 0.0;
  if (u_scan >= 1.0) return 1.0;
  if (u_fade > 0.5) return u_scan;
  float q = dot(d, u_sun2);
  float front = 1.2 - 2.45 * u_scan;
  return smoothstep(front - 0.035, front + 0.035, q);
}

float scanLine(vec2 d, float px) {
  if (u_known < 0.5 || u_scan >= 1.0 || u_fade > 0.5) return 0.0;
  float q = dot(d, u_sun2);
  float front = 1.2 - 2.45 * u_scan;
  return exp(-pow((q - front) / (1.4 * px), 2.0)) + 0.18 * smoothstep(front - 0.16, front, q) * step(q, front);
}

// Telescope image: soft, monochrome, noisy, lit from the right side.
vec4 telescope(vec2 d, float r, float soft) {
  float disc = smoothstep(1.0 + soft, 1.0 - soft * 1.4, r);
  vec3 nn = normalize(vec3(d, sqrt(max(0.0, 1.0 - min(r * r, 1.0)))));
  float lit = smoothstep(-0.4, 0.75, dot(nn, u_light));
  float lum = 0.12 + 0.3 * lit;
  float g = hash2(floor(gl_FragCoord.xy / (1.5 * u_dpr)) + vec2(floor(u_wall * 7.0) * 37.0, 0.0)) - 0.5;
  lum += g * 0.1;
  lum += gnoise(vec3(d * 2.4, u_wall * 0.12), u_seed + 5u) * 0.05;
  vec3 c = pal(P_OBSCURE) * lum * 1.8;
  float a = disc * 0.92;
  return vec4(c * a, a);
}

// ---- ring (gas giants) -------------------------------------------------------------
float ringDensity(float rho) {
  float t = (rho - u_ring.x) / (u_ring.y - u_ring.x);
  if (t < 0.0 || t > 1.0) return 0.0;
  float d = 0.55 + 0.45 * gnoise(vec3(rho * 34.0, 0.5, 0.5), u_seed + 211u);
  d *= 0.7 + 0.3 * sin(rho * 90.0);
  d *= smoothstep(0.0, 0.05, t) * smoothstep(1.0, 0.88, t);
  d *= 1.0 - 0.88 * exp(-pow((t - u_ring.w) / 0.022, 2.0));
  return clamp(d, 0.0, 1.0) * u_ring.z;
}

vec4 ringAt(vec2 d, float zFront, bool inDisc, float px, float lit) {
  vec3 N = u_ringN;
  if (abs(N.z) < 1e-3) return vec4(0.0);
  float zr = -(N.x * d.x + N.y * d.y) / N.z;
  if (inDisc && zr < zFront) return vec4(0.0);
  vec3 P = vec3(d, zr);
  float rho = length(P);
  float dens = ringDensity(rho);
  if (dens <= 0.0) return vec4(0.0);
  float pl = dot(P, u_light);
  vec3 perp = P - pl * u_light;
  float shadow = (pl < 0.0 && dot(perp, perp) < 1.0) ? 0.1 : 1.0;
  vec3 tint = mix(pal(P_GIANT), pal(P_IVORY), 0.35);
  float sun = 0.35 + 0.65 * abs(dot(N, u_light));
  vec3 c = tint * (0.06 + 0.94 * shadow * sun * lit);
  float a = dens * 0.78;
  return vec4(c * a, a);
}

float ringShadowOn(vec3 n) {
  if (u_cls != 5) return 1.0;
  float dn = dot(u_ringN, u_light);
  if (abs(dn) < 1e-4) return 1.0;
  float t = -dot(u_ringN, n) / dn;
  if (t <= 0.0) return 1.0;
  vec3 q = n + t * u_light;
  return 1.0 - 0.65 * ringDensity(length(q));
}

// ---- industry, remnants, hazards ------------------------------------------------------

// Lights and marks around one site, in local tangent coordinates (units of the site radius).
vec4 siteMark(int kind, vec2 uv, float pxs, float level, float inten, uint salt) {
  vec3 col = vec3(0.0);
  float a = 0.0;
  float rr = length(uv);
  if (kind == 0) {
    // retired (the command nexus, stage 10): no family has this index any more
    float core = exp(-pow(rr / max(0.09, 1.3 * pxs), 2.0));
    float halo = exp(-rr * rr * 5.0) * 0.18;
    col = pal(P_IVORY) * (core * 1.4 + halo) * inten;
    a = core;
  } else if (kind == 1) {
    // energy producer: an amber cluster of lights
    float n = 3.0 + level * 1.5;
    vec2 g = uv * n;
    vec2 cell = floor(g);
    float acc = 0.0;
    for (int x = -1; x <= 1; x++)
    for (int y = -1; y <= 1; y++) {
      vec2 cc = cell + vec2(float(x), float(y));
      float h1 = hash31(ivec3(ivec2(cc), 3), salt);
      float h2 = hash31(ivec3(ivec2(cc), 5), salt);
      float h3 = hash31(ivec3(ivec2(cc), 7), salt);
      vec2 p = (cc + vec2(h1, h2) * 0.8 + 0.1) / n;
      float keep = smoothstep(1.0, 0.25, length(p)) * (0.55 + 0.1 * level);
      if (h3 > keep) continue;
      float dd = length(uv - p);
      acc += exp(-pow(dd / max(0.35 / n, 1.1 * pxs), 2.0)) * (0.6 + 0.4 * h1);
    }
    float glow = exp(-rr * rr * 2.2) * 0.22;
    col = pal(P_ENERGY) * (acc + glow) * inten;
    a = min(acc, 1.0);
  } else if (kind == 2) {
    // datacenter: a fine blue grid of lit halls, denser with level
    float n = 3.0 + level * 1.5;
    vec2 g = uv * n;
    vec2 f = abs(fract(g + 0.5) - 0.5) / n;
    float fall = smoothstep(0.85, 0.4, max(abs(uv.x), abs(uv.y)));
    float lw = 0.008;
    float w = max(lw, 0.6 * pxs);
    float thin = lw / w; // a line thinner than a pixel dims rather than widens
    float lines = max(1.0 - smoothstep(w * 0.5, w * 1.5, f.x), 1.0 - smoothstep(w * 0.5, w * 1.5, f.y)) * 0.3 * thin;
    // halls vary: some dark, most lit at different strengths
    vec2 node = floor(g + 0.5);
    float hv = hash31(ivec3(ivec2(node), 11), salt);
    float lit = hv < 0.22 ? 0.0 : 0.45 + 0.55 * hash31(ivec3(ivec2(node), 13), salt);
    float nodes = exp(-pow(length(f) / max(0.035 / n, 0.9 * pxs), 2.0)) * mix(0.35, 1.0, min(1.0, 0.03 / n / max(pxs, 1e-4))) * lit;
    col = pal(P_CAPACITY) * (lines + nodes * 0.85) * fall * inten;
    a = max(lines, nodes) * fall;
  } else if (kind == 3) {
    // mining site: a faint working light (the scars are painted into the albedo)
    float core = exp(-pow(length(uv - vec2(0.15, -0.1)) / max(0.06, 1.1 * pxs), 2.0));
    col = mix(pal(P_ENERGY), pal(P_IVORY), 0.5) * core * 0.75 * inten;
    a = core * 0.7;
  } else {
    // other ground works: a few quiet ivory points
    float acc = 0.0;
    for (int i = 0; i < 4; i++) {
      float h1 = hash31(ivec3(i, 1, 9), salt);
      float h2 = hash31(ivec3(i, 2, 9), salt);
      vec2 p = (vec2(h1, h2) - 0.5) * 1.2;
      acc += exp(-pow(length(uv - p) / max(0.07, 1.0 * pxs), 2.0));
    }
    col = mix(pal(P_IVORY), pal(P_EMPIRE), 0.5) * acc * 0.55 * inten;
    a = min(acc, 1.0) * 0.6;
  }
  return vec4(col, a);
}

void tangent(vec3 c, out vec3 e1, out vec3 e2) {
  vec3 ref = abs(c.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  e1 = normalize(cross(ref, c));
  e2 = cross(c, e1);
}

// Mining scars darken the ground around the mine.
float scarAt(vec3 s) {
  float m = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= u_nsite) break;
    if (int(u_site[i].w) != 3) continue;
    vec3 c = u_site[i].xyz;
    float rad = u_siteB[i].z;
    float cd = dot(s, c);
    if (cd < cos(rad * 1.3)) continue;
    vec3 e1, e2;
    tangent(c, e1, e2);
    vec2 uv = vec2(dot(s, e1), dot(s, e2)) / rad;
    float gouge = pow(ridged(vec3(uv * vec2(1.0, 3.2) * 2.2, 0.5), 3, u_seed + 301u), 5.0);
    m = max(m, gouge * smoothstep(1.0, 0.35, length(uv)) * (0.55 + 0.1 * u_siteB[i].x));
  }
  return clamp(m, 0.0, 1.0);
}

vec3 siteLights(vec3 s, float w, out float cover) {
  vec3 acc = vec3(0.0);
  cover = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= u_nsite) break;
    vec3 c = u_site[i].xyz;
    float rad = u_siteB[i].z;
    if (dot(s, c) < cos(rad * 1.25)) continue;
    vec3 e1, e2;
    tangent(c, e1, e2);
    vec2 uv = vec2(dot(s, e1), dot(s, e2)) / rad;
    vec4 m = siteMark(int(u_site[i].w), uv, w / rad, u_siteB[i].x, u_siteB[i].y, u_seed + uint(i) * 977u);
    acc += m.rgb;
    cover = max(cover, m.a * u_siteB[i].y);
  }
  return acc;
}

// The remnant's works: a few sparse clusters of cold red lights spread round
// the world (so some always face the night), slowly breathing.
vec3 remnantLights(vec3 s, float w) {
  vec3 acc = vec3(0.0);
  for (int k = 0; k < 3; k++) {
    uvec3 h0 = pcg3(uvec3(u_seed, 77u + uint(k) * 13u, 5u));
    vec3 c0 = vec3(h0 & 0xFFFFu) / 32767.5 - 1.0 + vec3(0.0001);
    c0.y *= 0.6;
    c0 = normalize(c0);
    if (dot(s, c0) < 0.9) continue;
    for (int i = 0; i < 5; i++) {
      uvec3 h = pcg3(uvec3(u_seed, uint(i + k * 5) + 80u, 9u));
      vec3 off = (vec3(h & 0xFFFFu) / 32767.5 - 1.0) * 0.2;
      vec3 c = normalize(c0 + off);
      float d = length(s - c);
      float pulse = 0.6 + 0.4 * sin(u_wall * 1.1 + float(i + k * 5) * 2.1);
      float core = exp(-pow(d / max(0.01, 1.1 * w), 2.0));
      float halo = exp(-pow(d / max(0.035, 3.0 * w), 2.0)) * 0.18;
      acc += pal(P_REMNANT) * (core + halo) * pulse;
    }
  }
  return acc;
}

// A world someone else holds: its lights are seen, not its plans. A few
// steady clusters in the holder's colour, spread so some face the night.
vec3 heldLights(vec3 s, float w) {
  float acc = 0.0;
  for (int k = 0; k < 4; k++) {
    uvec3 h0 = pcg3(uvec3(u_seed, 141u + uint(k) * 17u, 3u));
    vec3 c0 = vec3(h0 & 0xFFFFu) / 32767.5 - 1.0 + vec3(0.0001);
    c0.y *= 0.55;
    c0 = normalize(c0);
    if (dot(s, c0) < 0.93) continue;
    for (int i = 0; i < 7; i++) {
      uvec3 h = pcg3(uvec3(u_seed, uint(i + k * 7) + 160u, 11u));
      vec3 c = normalize(c0 + (vec3(h & 0xFFFFu) / 32767.5 - 1.0) * 0.16);
      float d = length(s - c);
      acc += exp(-pow(d / max(0.008, 1.1 * w), 2.0)) + exp(-pow(d / max(0.03, 3.0 * w), 2.0)) * 0.15;
    }
  }
  return u_held.rgb * acc * u_held.a;
}

// ---- singular sites ---------------------------------------------------------------------
// One-off features (the contract's Site). Tints the ground in place and
// returns the light it gives off; night is 0 by day, 1 by night.
vec3 singularSite(vec3 s, float w, float night, inout vec3 alb) {
  int k = int(u_sing.x + 0.5);
  vec3 c = u_singDir;
  if (k == 3) {
    // tidal furnace: a hot band round the world, flexed by the tides
    float y = dot(s, c) + 0.045 * gnoise(s * 2.3, u_seed + 601u);
    float hw = 0.06 + 0.02 * gnoise(s * 4.1 + 3.0, u_seed + 607u);
    float band = smoothstep(hw, hw * 0.25, abs(y));
    if (band <= 0.0) return vec3(0.0);
    float crack = pow(ridged(s * 7.5, 3, u_seed + 613u), 3.0);
    alb = mix(alb, pal(P_VOLCANIC) * 0.5, band * 0.6);
    float flick = 0.85 + 0.15 * sin(u_wall * 1.3 + dot(s, vec3(11.0, 5.0, 7.0)));
    return pal(P_EMBER) * band * (0.2 + 0.8 * crack) * u_sing.y * flick * (0.3 + 0.7 * night) * 1.3;
  }
  float rad = u_sing.w;
  if (dot(s, c) < cos(rad * 1.5)) return vec3(0.0);
  vec3 e1, e2;
  tangent(c, e1, e2);
  vec2 uv = vec2(dot(s, e1), dot(s, e2));
  if (k == 1) {
    // dormant array: a regular lattice of halls, dark until someone holds it
    float aa = w / rad;
    vec2 q = uv / rad;
    // old and half buried: a ragged edge, eroded patches
    float sq = max(abs(q.x), abs(q.y)) + 0.05 * gnoise(vec3(q * 3.0, 0.7), u_seed + 641u);
    float foot = smoothstep(1.0 + aa, 1.0 - aa, sq);
    if (foot <= 0.0) return vec3(0.0);
    float cell = u_singCell;
    vec2 g = uv / cell;
    vec2 fl = abs(fract(g + 0.5) - 0.5) * cell;
    float lw0 = cell * 0.06;
    float lw = max(lw0, 0.7 * w);
    float lines = max(1.0 - smoothstep(lw * 0.5, lw * 1.5, fl.x), 1.0 - smoothstep(lw * 0.5, lw * 1.5, fl.y)) * (lw0 / lw);
    vec2 fc = fract(g) - 0.5;
    float h = hash31(ivec3(ivec2(floor(g)), 17), u_seed);
    float ca = w / cell;
    float hall = step(h, 0.7) * smoothstep(0.3 + ca, 0.3 - ca, max(abs(fc.x), abs(fc.y)));
    float rim = 1.0 - smoothstep(0.0, aa * 1.5 + 0.015, abs(sq - 1.0));
    float wear = 0.5 + 0.5 * smoothstep(-0.35, 0.35, gnoise(vec3(q * 2.2, 2.1), u_seed + 643u));
    float hv = 0.42 + 0.36 * hash31(ivec3(ivec2(floor(g)), 19), u_seed);
    alb = mix(alb, alb * hv, hall * 0.85 * foot * wear);
    alb = mix(alb, alb * 0.45, lines * 0.6 * foot * wear);
    alb = mix(alb, pal(P_IVORY) * 0.55, rim * 0.16 * wear);
    vec3 em = vec3(0.0);
    if (u_sing.z > 0.0) {
      // lit halls: a soft point of light over a faint fill, not a lit tile
      float pt = exp(-dot(fc, fc) / max(0.025, ca * ca));
      em = u_singCol * step(h, 0.5) * (hall * 0.12 + pt * 0.75) * u_sing.z * (0.2 + 0.8 * night);
    } else if (u_remnant > 0.5) {
      // held by a remnant: a few halls still burn, cold red
      em = pal(P_REMNANT) * hall * step(h, 0.08) * (0.6 + 0.4 * sin(u_wall * 1.1 + h * 40.0)) * 0.55 * night;
    }
    return em * foot;
  }
  // deep vein: a long rose seam with a few side cracks, in rare-material rose
  vec2 q = uv / rad;
  float taper = 1.0 - q.x * q.x;
  if (taper <= 0.0) return vec3(0.0);
  float ph = float(u_seed & 255u) / 40.0;
  float curve = 0.2 * sin(q.x * 2.2 + ph) + 0.07 * gnoise(vec3(q.x * 3.0, 0.5, ph), u_seed + 621u);
  float dist = abs(q.y - curve);
  float aa = w / rad;
  float wid = 0.085 * taper * (0.8 + 0.4 * gnoise(vec3(q.x * 6.0, 1.5, ph), u_seed + 627u)) + 0.012;
  float seam = smoothstep(wid + aa, max(wid - aa, 0.0), dist);
  float core = smoothstep(wid * 0.35 + aa, 0.0, dist) * taper;
  float side = smoothstep(0.8, 0.95, ridged(vec3(q * 3.2, ph), 3, u_seed + 631u)) * smoothstep(0.45, 0.05, dist) * taper;
  float m = clamp(max(seam, side * 0.75), 0.0, 1.0);
  // churned dark ground either side of the seam, then the rose rock itself
  float halo = exp(-pow(dist / (wid * 4.0 + aa), 2.0)) * taper;
  alb = mix(alb, pal(P_SCAR) * 0.8, halo * 0.7);
  alb = mix(alb, pal(P_RARE) * 0.78, m * 0.9);
  alb = mix(alb, pal(P_RARE) * 1.08, core * 0.6);
  return pal(P_RARE) * (seam * 0.2 + core * 0.25 + side * 0.06) * (0.35 + 0.65 * u_sing.z) * (0.2 + 0.8 * night);
}

vec3 aurora(vec3 n) {
  vec3 b = u_mi * n;
  float colat = acos(clamp(abs(b.y), 0.0, 1.0));
  float ring = exp(-pow((colat - 0.34) / 0.055, 2.0));
  float curtain = 0.5 + 0.5 * gnoise(vec3(b.x * 7.0, b.z * 7.0, u_time * 0.04 + sign(b.y) * 3.0), u_seed + 401u);
  return pal(P_AURORA) * ring * curtain;
}

// Everything that needs screen-space derivatives is gathered here, in uniform control flow.
struct Frag {
  vec2 d;
  float r;
  float z;
  vec3 n;     // view-space normal (clamped to the limb outside the disc)
  vec3 s;     // body-space direction
  vec4 A;     // albedo, height
  vec4 B;     // glow, ore, water, lumps
  float cloud;
  vec3 nb;    // bumped normal
  float w;    // angular size of one pixel on the surface
  float px;   // one pixel in globe radii
};

vec3 bumped(vec3 n, vec3 dndx, vec3 dndy, float dhx, float dhy, float k) {
  vec3 r1 = cross(dndy, n), r2 = cross(n, dndx);
  float det = dot(dndx, r1);
  if (abs(det) < 1e-12) return n;
  return normalize(abs(det) * n - sign(det) * (dhx * r1 + dhy * r2) * k);
}

// ---- the planet impostor --------------------------------------------------------------

// Air colour: blue for water worlds and giants, a warm ash haze over volcanic ones.
vec3 atmoColour() {
  return u_cls == 2 ? mix(pal(P_DUST), pal(P_EMBER), 0.25) * 0.8 : pal(P_ATMO);
}

vec4 planet(Frag f) {
  vec2 d = f.d;
  float r = f.r, z = f.z, px = f.px;
  vec3 n = f.n;
  float rev = revealMix(d);
  vec4 outc = vec4(0.0);

  // the telescope image (obscured, or not yet scanned)
  vec4 tele = rev < 1.0 ? telescope(d, r, 0.1) : vec4(0.0);
  if (u_cls == 5 && rev < 1.0) {
    // only the rough silhouette of the ring
    vec3 N = u_ringN;
    if (abs(N.z) > 1e-3) {
      float zr = -(N.x * d.x + N.y * d.y) / N.z;
      float rho = length(vec3(d, zr));
      float band = smoothstep(u_ring.x - 0.12, u_ring.x + 0.05, rho) * smoothstep(u_ring.y + 0.12, u_ring.y - 0.05, rho);
      bool behind = r < 1.0 && zr < z;
      float ra = band * 0.32 * (behind ? 0.0 : 1.0);
      tele = vec4(pal(P_OBSCURE) * 0.42 * ra + tele.rgb * (1.0 - ra), ra + tele.a * (1.0 - ra));
    }
  }

  if (rev > 0.0) {
    float cover = clamp((1.0 - r) / px + 0.5, 0.0, 1.0);
    vec4 disc = vec4(0.0);
    if (cover > 0.0) {
      vec3 s = f.s;
      vec3 alb = f.A.rgb;
      vec3 nb = f.nb;
      float w = f.w;

      float ndl0 = dot(n, u_light);
      float ndl = dot(nb, u_light);
      float day = smoothstep(-0.12, 0.3, ndl0);

      // industry on the ground
      float scar = u_nsite > 0 ? scarAt(s) : 0.0;
      alb = mix(alb, pal(P_SCAR), scar * 0.7);
      // a singular site, if this world has one the player knows of
      vec3 singEm = u_sing.x > 0.5 ? singularSite(s, w, 1.0 - day, alb) : vec3(0.0);
      float diff = clamp((ndl + 0.12) / 1.12, 0.0, 1.0);
      float shade = mix(0.03, 1.0, pow(diff, 0.95)) * (0.78 + 0.22 * z);
      shade *= ringShadowOn(n);
      vec3 sun = mix(pal(P_SUN), vec3(1.0), 0.4);
      vec3 col = alb * shade * sun;

      // clouds and dust drift on their own layer
      if (u_cls == 0 || u_cls == 3 || (u_tr.w > 0.5 && (u_cls == 1 || u_cls == 2))) {
        float cl = f.cloud;
        vec3 cc = u_cls == 1 ? pal(P_DUST) : u_cls == 2 ? pal(P_VOLCANIC) * 1.4 : pal(P_CLOUD);
        float k = u_cls == 0 ? 0.88 : u_cls == 3 ? 0.55 : 0.5;
        float cshade = mix(0.025, 1.0, clamp((ndl0 + 0.1) / 1.1, 0.0, 1.0));
        col = mix(col, cc * cshade * sun, cl * k);
        alb = mix(alb, cc, cl * k * 0.5);
      }

      // a restrained glint on open water
      if (u_cls == 0) {
        vec3 h = normalize(u_light + vec3(0.0, 0.0, 1.0));
        float sp = pow(max(dot(nb, h), 0.0), 60.0) * f.B.b * 0.16 * day;
        col += sun * sp;
      }

      // night side: a little earthshine so the disc still reads
      col += vec3(0.012, 0.014, 0.02) * (1.0 - day);

      // glowing ground: fissures, lava, cryo-vents
      if (f.B.r > 0.0) {
        vec3 gc = u_cls == 3 ? mix(pal(P_CREVASSE), pal(P_FROST), 0.35) : pal(P_EMBER);
        float gk = u_cls == 3 ? 0.4 : 0.9;
        // a volcanic world is never quiet: its lava breathes, patch by patch
        float breathe = u_cls == 2 ? 0.78 + 0.22 * sin(u_wall * 0.9 + dot(s, vec3(7.0, 3.0, 5.0)) * 2.0) : 1.0;
        col += gc * f.B.r * gk * breathe * (0.18 + 0.82 * (1.0 - day));
      }

      col += singEm;

      // the player's industry, mostly seen at night
      if (u_nsite > 0) {
        float lc;
        vec3 li = siteLights(s, w, lc);
        col += li * (0.25 + 0.75 * (1.0 - day));
      }

      // someone else's world: their lights, in their colour
      if (u_held.a > 0.0 && u_cls != 5) col += heldLights(s, w) * (0.15 + 0.85 * (1.0 - day));

      if (u_remnant > 0.5) col += remnantLights(s, w) * (1.0 - day) * 0.9;

      if (u_tr.w > 0.5 && (u_cls == 0 || u_cls == 3 || u_cls == 5)) {
        col += aurora(n) * (0.15 + 0.85 * (1.0 - day)) * 0.55;
      }

      // graticule: turns with the world
      float lat = asin(clamp(s.y, -1.0, 1.0));
      float lon = atan(s.z, s.x);
      float stepA = PI / 6.0;
      float dl = abs(fract(lat / stepA + 0.5) - 0.5) * stepA;
      float dm = abs(fract(lon / stepA + 0.5) - 0.5) * stepA * cos(lat);
      float lw = w * 0.8;
      float gl = 1.0 - smoothstep(lw * 0.4, lw * 1.2, dl);
      float gm = (1.0 - smoothstep(lw * 0.4, lw * 1.2, dm)) * step(abs(lat), 1.36);
      float eq = 1.0 - smoothstep(lw * 0.4, lw * 1.2, abs(lat));
      // (only once the globe is big enough for a grid to read as one)
      float grat = max(max(gl, gm), eq * 1.5) * smoothstep(0.0, 0.12, z) * smoothstep(60.0, 140.0, u_radius / u_dpr);
      col = mix(col, pal(P_IVORY), clamp(grat, 0.0, 1.0) * (0.045 + 0.05 * day) * (u_cls == 5 ? 0.6 : 1.0));

      // atmosphere haze along the lit limb
      col += atmoColour() * pow(1.0 - z, 2.4) * u_atmo * day * 0.4;

      // restraint: soften saturation, add a little grain
      col = mix(vec3(luma(col)), col, 0.86);
      col += (hash2(gl_FragCoord.xy) - 0.5) * 0.022;

      // the limb: one fine line
      float e = (1.0 - r) / px;
      float limb = 1.0 - smoothstep(0.0, 1.1, abs(e - 0.7));
      col = mix(col, pal(P_IVORY), limb * 0.32);

      disc = vec4(max(col, 0.0) * cover, cover);
    }
    // atmosphere: a thin rim outside the disc, on the sunward side
    if (r > 1.0 && u_atmo > 0.0) {
      float t = (r - 1.0) / 0.04;
      vec2 dn = d / max(r, 1e-4);
      float side = smoothstep(-0.25, 0.7, dot(dn, normalize(u_light.xy + vec2(1e-4))));
      float g = exp(-t * 2.2) * u_atmo * side * 0.5;
      disc = vec4(atmoColour() * g, g) + disc * (1.0 - g);
    }
    // ring
    if (u_cls == 5) {
      vec4 rg = ringAt(d, z, r < 1.0, px, 1.0);
      disc = rg + disc * (1.0 - rg.a);
    }
    outc = disc * rev;
  }
  outc += tele * (1.0 - rev);
  // shimmer: radiation around airless moons
  if (u_tr.w > 0.5 && rev > 0.0 && u_cls == 4) {
    float t = abs(r - 1.025) / 0.03;
    float sh = exp(-t * t) * pow(0.5 + 0.5 * gnoise(vec3(d * 11.0, u_wall * 0.7), u_seed + 503u), 2.0) * 0.3 * rev;
    outc += vec4(pal(P_SHIMMER) * sh, sh);
  }
  float sl = scanLine(d, px) * step(r, 1.0);
  outc += vec4(pal(P_IVORY) * sl * 0.6, sl * 0.6);
  return outc;
}

// ---- the asteroid cluster -------------------------------------------------------------

vec4 rocks(vec2 d, float px) {
  float rev = revealMix(d);
  float bestZ = -1e9;
  int hit = -1;
  vec3 hn = vec3(0.0, 0.0, 1.0);
  float hcov = 0.0;
  float tele = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= u_nrock) break;
    vec4 rk = u_rock[i];
    vec2 q = (d - rk.xy) / rk.w;
    float qq = dot(q, q);
    tele = max(tele, smoothstep(1.35, 0.55, sqrt(qq)));
    if (qq > 2.2) continue;
    vec3 dirV = vec3(q / sqrt(max(qq, 1e-8)), 0.0);
    float lump = u_ready > 0.5 ? textureLod(u_tb, u_rockM[i] * dirV, 2.0).b : 0.5;
    float rho = 1.0 + (lump - 0.5) * 2.4 * u_rockLump[i];
    float qr = sqrt(qq) / rho;
    float edge = (1.0 - qr) * rk.w * rho / px;
    if (edge < -0.5) continue;
    float nz = sqrt(max(0.0, 1.0 - qr * qr));
    float zz = rk.z + nz * rk.w * rho;
    if (zz > bestZ) {
      bestZ = zz;
      hit = i;
      hn = normalize(vec3(q / rho, nz));
      hcov = clamp(edge + 0.5, 0.0, 1.0);
    }
  }
  // derivatives and filtered fetches in uniform control flow
  int hi = max(hit, 0);
  vec3 s = u_rockM[hi] * hn;
  vec4 A = texture(u_ta, s);
  vec3 dndx = dFdx(hn), dndy = dFdy(hn);
  float dhx = dFdx(A.a), dhy = dFdy(A.a);
  float w = length(fwidth(hn));
  vec4 outc = vec4(0.0);
  if (rev > 0.0 && hit >= 0) {
    vec3 alb = A.rgb;
    vec3 nb = hcov < 0.999 ? hn : bumped(hn, dndx, dndy, dhx, dhy, 0.05 * smoothstep(0.0, 0.3, hn.z));
    float ndl = dot(nb, u_light);
    float day = smoothstep(-0.1, 0.3, dot(hn, u_light));
    float diff = clamp((ndl + 0.08) / 1.08, 0.0, 1.0);
    vec3 sun = mix(pal(P_SUN), vec3(1.0), 0.4);
    // a singular site and a holder's lights live on the dominant rock
    vec3 singEm = (hit == 0 && u_sing.x > 0.5) ? singularSite(s, w, 1.0 - day, alb) : vec3(0.0);
    vec3 col = alb * mix(0.025, 1.0, diff) * sun * (0.8 + 0.2 * hn.z);
    col += singEm;
    if (u_held.a > 0.0 && hit == 0) col += heldLights(s, w) * (0.15 + 0.85 * (1.0 - day));
    if (u_remnant > 0.5) col += remnantLights(s, w) * (1.0 - day);
    col = mix(vec3(luma(col)), col, 0.86);
    col += (hash2(gl_FragCoord.xy) - 0.5) * 0.02;
    float limb = (1.0 - smoothstep(0.0, 1.0, abs(hcov - 0.5) * 2.0)) * 0.25;
    col = mix(col, pal(P_IVORY), limb);
    outc = vec4(col * hcov, hcov) * rev;
  }
  if (rev < 1.0) {
    float lum = 0.14 + 0.2 * smoothstep(-0.6, 0.8, dot(normalize(vec3(d, 0.4)), u_light));
    float g = hash2(floor(gl_FragCoord.xy / (1.5 * u_dpr)) + vec2(floor(u_wall * 7.0) * 37.0, 0.0)) - 0.5;
    lum += g * 0.1;
    float a = tele * 0.85;
    outc += vec4(pal(P_OBSCURE) * lum * 1.8 * a, a) * (1.0 - rev);
  }
  if (u_tr.w > 0.5 && rev > 0.0) {
    float r = length(d);
    float sh = smoothstep(1.5, 0.6, r) * (0.5 + 0.5 * gnoise(vec3(d * 6.0, u_wall * 0.6), u_seed + 503u));
    sh = pow(sh, 3.0) * 0.12 * rev;
    outc += vec4(pal(P_SHIMMER) * sh, sh);
  }
  float sl = scanLine(d, px) * smoothstep(0.2, 0.9, tele);
  outc += vec4(pal(P_IVORY) * sl * 0.6, sl * 0.6);
  return outc;
}

void main() {
  vec2 d = (gl_FragCoord.xy - u_center) / u_radius;
  float px = 1.0 / u_radius;
  if (u_cls == 6) {
    o = rocks(d, px) * u_alpha;
    return;
  }
  Frag f;
  f.d = d;
  f.px = px;
  f.r = length(d);
  f.z = sqrt(max(0.0, 1.0 - min(f.r * f.r, 1.0)));
  f.n = normalize(vec3(d, f.z));
  f.s = u_m * f.n;
  f.A = texture(u_ta, f.s);
  f.B = texture(u_tb, f.s);
  f.cloud = texture(u_tb, u_mc * f.n).a;
  f.w = length(fwidth(f.n));
  // Relief from the height map by differences along the surface, one texel
  // or one pixel apart, whichever is larger: smooth at any zoom, and free of
  // the blocky facets screen-space derivatives give a magnified texture.
  vec3 e1, e2;
  tangent(f.s, e1, e2);
  float eps = max(u_texel, f.w);
  float hx = texture(u_ta, f.s + e1 * eps).a - texture(u_ta, f.s - e1 * eps).a;
  float hy = texture(u_ta, f.s + e2 * eps).a - texture(u_ta, f.s - e2 * eps).a;
  vec3 grad = (e1 * hx + e2 * hy) / (2.0 * eps);
  float bump = (u_cls == 5 ? 0.01 : u_bump) * smoothstep(0.0, 0.25, f.z) * u_ready;
  f.nb = transpose(u_m) * normalize(f.s - grad * bump);
  o = planet(f) * u_alpha;
}
`;

