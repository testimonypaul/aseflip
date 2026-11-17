import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import './WormholeCity.css';

// Cartoon Town frontend connected to the deployed Wormhole City testnet contract when VITE_WORMHOLE_CITY_CONTRACT_ADDRESS is configured.
const ROUND_SECONDS = 2 * 60;
const SCORE_SUBMISSION_SECONDS = 120;
const LOBBY_COUNTDOWN_SECONDS = 60;
const PRACTICE_ENTRY_ASE = 5;
const LOBBY_ENTRY_ASE = 10;
const COMPETITION_PREVIEW = true;
const COMPETITION_PRIZE_POOL_ASE = 4000;
const COMPETITION_ENTRY_ASE = 1;
const LOBBY_MAINTENANCE = false;
const MIN_LOBBY_PLAYERS = 3;
const WORMHOLE_REALTIME_URL = String(import.meta.env.VITE_WORMHOLE_REALTIME_URL || '').trim();
const WEEKLY_LEADERBOARD_KEY = 'wormhole-city-weekly-top3-v1';
const PRACTICE_BEST_KEY = 'wormhole-city-practice-best-v1';
const WORLD_EDGE = 65;
const WORLD_SCALE = 2; // Double the physical land footprint without changing gameplay coordinates.
const ZOOM_OPTIC_OPTIONS = [{ level: 2, price: 0 }, { level: 4, price: 5 }, { level: 8, price: 10 }];
const START_RADIUS = 0.72;
const SHOP_STORAGE_KEY = 'wormhole-city-frontend-preview-v2';
const PLAYER_NAME_KEY = 'wormhole-city-player-name';
const GRAPHICS_KEY = 'wormhole-city-graphics-quality';
const ACTIVE_MATCH_STORAGE_PREFIX = 'wormhole-city-v7-active-match:';
const PENDING_PRACTICE_STORAGE_KEY = 'wormhole-city-v7-pending-practice-payment';
const MATCH_SCORE_STORAGE_PREFIX = 'wormhole-city-v7-local-score:';
const WEI_PER_ASE = 10n ** 18n;
const toWei = (ase) => (BigInt(String(ase)) * WEI_PER_ASE).toString();
const shortAddress = (value) => { const text = String(value || ''); return text.length > 16 ? `${text.slice(0, 9)}…${text.slice(-5)}` : text || 'Wallet'; };
const sameAddress = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const payoutWeiForAddress = (match, address) => {
  const entry = Object.entries(match?.payouts || {}).find(([player]) => sameAddress(player, address));
  try { return BigInt(String(entry?.[1] || '0')); } catch { return 0n; }
};

const normalizeViewValue = (value) => { if (typeof value === 'string' && /^[\[{]/.test(value.trim())) { try { return JSON.parse(value); } catch { return value; } } return value; };
const readPendingPracticePayment = () => { try { const value = JSON.parse(window.localStorage.getItem(PENDING_PRACTICE_STORAGE_KEY) || 'null'); return value && typeof value.txHash === 'string' ? value : null; } catch { return null; } };
const clearPendingPracticePayment = () => { try { window.localStorage.removeItem(PENDING_PRACTICE_STORAGE_KEY); } catch { /* browser storage is optional */ } };
const COLOR_OPTIONS = [
  { id: 'cyan', name: 'Cyan', color: '#5bdbf4', price: 0 },
  { id: 'violet', name: 'Violet', color: '#b99bff', price: 5 },
  { id: 'coral', name: 'Coral', color: '#ff7184', price: 5 },
  { id: 'gold', name: 'Gold', color: '#ffc857', price: 5 },
  { id: 'mint', name: 'Mint', color: '#62e6b5', price: 5 },
  { id: 'rose', name: 'Rose', color: '#ff82c8', price: 5 },
  { id: 'blue', name: 'Electric Blue', color: '#65aaff', price: 5 },
  { id: 'ice', name: 'Ice White', color: '#eaf7ff', price: 5 },
];
const RIM_OPTIONS = [
  { id: 'flower', name: 'Flower' },
  { id: 'star', name: 'Star' },
  { id: 'gear', name: 'Gear' },
  { id: 'halo', name: 'Halo' },
];
const DEFAULT_CUSTOMIZATION = {
  color: '#5bdbf4', colorId: 'cyan', rimStyle: 'plain',
  ownedColors: ['cyan'], ownedRims: [], boosts: 0,
};
const ROAD_COORDS = Array.from({ length: 13 }, (_, index) => (index - 6) * 10); // 140 x 140 square map
const BUILDING_COLORS = ['#70c8f4', '#f58e89', '#ffd16e', '#9cd9bb', '#b6a2f5', '#f3b5d8'];
const CAR_COLORS = ['#f35b64', '#27b6b0', '#f5c14e', '#f7f7f4', '#5079ed', '#303947', '#f18c43'];
const PRACTICE_BOT_DEFS = [
  { id: 'bot-nova', name: 'Nova', color: '#ff6b77', x: -25, z: -25 },
  { id: 'bot-volt', name: 'Volt', color: '#ffc857', x: 25, z: -23 },
  { id: 'bot-mint', name: 'Mint', color: '#63e6b5', x: -24, z: 24 },
  { id: 'bot-orbit', name: 'Orbit', color: '#b99bff', x: 24, z: 24 },
];

function readCustomization() {
  if (typeof window === 'undefined') return DEFAULT_CUSTOMIZATION;
  try {
    const saved = JSON.parse(window.localStorage.getItem(SHOP_STORAGE_KEY) || 'null') || {};
    const ownedColors = Array.isArray(saved.ownedColors) ? saved.ownedColors.filter((id) => COLOR_OPTIONS.some((item) => item.id === id)) : ['cyan'];
    if (!ownedColors.includes('cyan')) ownedColors.unshift('cyan');
    const ownedRims = Array.isArray(saved.ownedRims) ? saved.ownedRims.filter((id) => RIM_OPTIONS.some((item) => item.id === id)) : [];
    const colorId = ownedColors.includes(saved.colorId) ? saved.colorId : 'cyan';
    const color = COLOR_OPTIONS.find((item) => item.id === colorId)?.color || DEFAULT_CUSTOMIZATION.color;
    const rimStyle = saved.rimStyle === 'plain' || ownedRims.includes(saved.rimStyle) ? saved.rimStyle : 'plain';
    return {
      color, colorId, rimStyle, ownedColors, ownedRims,
      boosts: Number.isInteger(saved.boosts) && saved.boosts > 0 ? Math.min(saved.boosts, 999) : 0,
    };
  } catch {
    return DEFAULT_CUSTOMIZATION;
  }
}

function getInitialGraphicsQuality() {
  // Respect a saved player choice. Otherwise start with a device-aware preset so
  // lower-memory phones do not begin by rendering the heaviest scene.
  try {
    const saved = window.localStorage.getItem(GRAPHICS_KEY);
    if (['High', 'Medium', 'Low'].includes(saved)) return saved;
    const cores = Number(navigator.hardwareConcurrency || 0);
    const memory = Number(navigator.deviceMemory || 0);
    const compactScreen = window.matchMedia?.('(max-width: 760px)').matches || window.innerWidth <= 760;
    if ((memory > 0 && memory <= 3) || (cores > 0 && cores <= 4)) return 'Low';
    if (compactScreen || (memory > 0 && memory <= 6) || (cores > 0 && cores <= 6)) return 'Medium';
    return 'High';
  } catch {
    return 'Medium';
  }
}

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6D2B79F5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (random, values) => values[Math.floor(random() * values.length)];
const between = (random, min, max) => min + random() * (max - min);
const roadlineDistance = (value) => Math.abs(value - Math.round(value / 10) * 10);
const isGreenArea = (x, z, margin = 2.78) => roadlineDistance(x) >= margin && roadlineDistance(z) >= margin;
const COLLISION_KINDS = new Set(['house', 'bungalow', 'building', 'tower', 'kiosk', 'tree', 'palm', 'rock', 'person', 'bin', 'tyre', 'log', 'railing', 'lamp', 'car']);
function hasNearbyObject(items, x, z, extra = 0.55, kinds = COLLISION_KINDS) {
  return items.some((item) => item.active && kinds.has(item.kind) && Math.hypot(item.x - x, item.z - z) < Math.max(0.75, Number(item.footprint || 0.4) + extra));
}

function addItem(list, kind, random, x, z, options = {}) {
  const item = {
    id: `${kind}-${list.length}-${Math.round((x + 45) * 100)}-${Math.round((z + 45) * 100)}`,
    kind,
    x,
    z,
    rotationY: options.rotationY ?? 0,
    width: options.width ?? 1,
    height: options.height ?? 1,
    depth: options.depth ?? 1,
    color: options.color ?? '#ffffff',
    roofColor: options.roofColor ?? '#e96f69',
    footprint: options.footprint ?? 0.5,
    requiredSize: options.requiredSize ?? 0.8,
    gain: options.gain ?? 0.055,
    points: options.points ?? 10,
    active: true,
    sinking: false,
    sinkingBy: null,
    sinkElapsed: 0,
    group: null,
    randomSeed: random(),
    moving: Boolean(options.moving),
    travelAxis: options.travelAxis || null,
    travelDirection: options.travelDirection || 1,
    trafficSpeed: options.trafficSpeed || 0,
    trafficStopped: false,
  };
  list.push(item);
  return item;
}

function buildCity(seed = 1) {
  const random = seededRandom(seed);
  const items = [];
  const cellCenters = Array.from({ length: 12 }, (_, index) => (index - 5.5) * 10);
  // Cartoon Town uses two landscaped boulevards, with a planted setback along the roads,
  // compact residential blocks behind the tree rows, and the central civic landmark/plaza.
  const treeLinedRoads = new Set([-30, 30]);
  const treeLanePoints = [];
  const treeLaneAlong = cellCenters.filter((value) => Math.abs(value) >= 15);
  treeLaneAlong.forEach((along) => {
    treeLinedRoads.forEach((road) => {
      [-1, 1].forEach((side) => {
        treeLanePoints.push({ x: road + side * 3.9, z: along });
        treeLanePoints.push({ x: along, z: road + side * 3.9 });
      });
    });
  });
  const nearTreeLane = (x, z, radius = 1.35) => treeLanePoints.some((point) => Math.hypot(point.x - x, point.z - z) < radius);
  const plannedBlockOffset = (center) => {
    let min = -1.55;
    let max = 1.55;
    // Keep building footprints entirely inside the green block plots instead of spilling into asphalt.
    if (treeLinedRoads.has(center - 5)) min = 0.3;
    if (treeLinedRoads.has(center + 5)) max = -0.3;
    return between(random, min, max);
  };

  // Residential, shop and apartment blocks sit behind the landscaped street edge.
  cellCenters.forEach((cx) => {
    cellCenters.forEach((cz) => {
      const count = random() > 0.40 ? 2 : 1;
      for (let index = 0; index < count; index += 1) {
        const x = cx + plannedBlockOffset(cx);
        const z = cz + plannedBlockOffset(cz);
        const styleRoll = random();
        if (styleRoll > 0.82) {
          const width = between(random, 1.0, 1.35);
          const depth = between(random, 0.85, 1.2);
          const height = between(random, 0.9, 1.2);
          addItem(items, 'kiosk', random, x, z, { width, depth, height, color: pick(random, ['#f8c15c', '#f18d75', '#62c7ba', '#b9a1ed']), roofColor: pick(random, ['#f4f6fa', '#e76f51', '#36485b']), footprint: 0.7, requiredSize: 1.15, gain: 0.055, points: 14 });
        } else if (styleRoll > 0.57) {
          const width = between(random, 1.25, 1.7);
          const depth = between(random, 1.15, 1.6);
          const height = between(random, 1.0, 1.45);
          addItem(items, 'bungalow', random, x, z, { width, depth, height, color: pick(random, ['#fff0cf', '#d8f0ec', '#f7d8dc', '#dfe5ff', '#f6e5b4']), roofColor: pick(random, ['#d65c56', '#506075', '#6a8b68', '#d18c54']), footprint: Math.max(width, depth) * 0.54, requiredSize: 1.75, gain: 0.075, points: 20 });
        } else if (styleRoll > 0.29) {
          const width = between(random, 1.5, 2.25);
          const depth = between(random, 1.4, 2.2);
          const height = between(random, 2.1, 3.2);
          addItem(items, 'building', random, x, z, {
            width, depth, height, color: pick(random, BUILDING_COLORS), roofColor: pick(random, ['#f4f6fa', '#66758a', '#e6c77b']),
            footprint: Math.max(width, depth) * 0.52, requiredSize: between(random, 2.0, 2.9), gain: 0.085, points: 25,
          });
        } else {
          const width = between(random, 1.15, 1.75);
          const depth = between(random, 1.15, 1.75);
          const height = between(random, 1.05, 1.5);
          addItem(items, 'house', random, x, z, {
            width, depth, height, color: pick(random, ['#fff0cf', '#d8f0ec', '#f7d8dc', '#dfe5ff', '#f6e5b4']),
            roofColor: pick(random, ['#d65c56', '#506075', '#6a8b68', '#d18c54']),
            footprint: Math.max(width, depth) * 0.52, requiredSize: between(random, 1.65, 2.2), gain: 0.07, points: 18,
          });
        }
      }
    });
  });

  // Decor is deliberately separated by surface: trees/palms/rocks in green plots,
  // pedestrians on pavements, and traffic/loose street props on the street edge.
  cellCenters.forEach((cx) => {
    cellCenters.forEach((cz) => {
      const treeCount = random() > 0.78 ? 2 : 1;
      let placedTrees = 0;
      for (let attempt = 0; attempt < 7 && placedTrees < treeCount; attempt += 1) {
        const treeX = cx + between(random, -2.28, 2.28);
        const treeZ = cz + between(random, -2.28, 2.28);
        if (!isGreenArea(treeX, treeZ, 2.78)) continue;
        if (Math.hypot(treeX - 5.2, treeZ - 5.4) < 3.3) continue; // Keep the landmark plaza open.
        if (hasNearbyObject(items, treeX, treeZ, 0.78, new Set(['house', 'bungalow', 'building', 'tower', 'kiosk', 'tree', 'palm', 'rock']))) continue;
        addItem(items, 'tree', random, treeX, treeZ, {
          width: 0.8, depth: 0.8, height: between(random, 1.8, 2.9),
          color: pick(random, ['#4caa70', '#5bb878', '#3c9564', '#6dc78b']),
          footprint: 0.44, requiredSize: 0.58, gain: 0.055, points: 9,
        });
        placedTrees += 1;
      }

      // Static pedestrians stand along the pavements rather than on road lanes or in lawns.
      if (random() > 0.34) {
        const personSpot = pick(random, [
          [cx - 2.84, cz + between(random, -1.5, 1.5)],
          [cx + 2.84, cz + between(random, -1.5, 1.5)],
          [cx + between(random, -1.5, 1.5), cz - 2.84],
          [cx + between(random, -1.5, 1.5), cz + 2.84],
        ]);
        addItem(items, 'person', random, personSpot[0], personSpot[1], {
          width: 0.34, depth: 0.32, height: 1.28,
          color: pick(random, ['#e76f51', '#f1ad3d', '#4f86c6', '#39a68a', '#a66bc2', '#d65c72', '#f0efe9']),
          roofColor: pick(random, ['#7d4a34', '#a86c47', '#c98e63', '#e0b18a', '#5d3a2a']),
          footprint: 0.26, requiredSize: 0.42, gain: 0.035, points: 5,
        });
      }

      // Palm trees and boulders sit in lawn pockets, with rejection checks against buildings.
      if (random() > 0.68) {
        const px = cx + between(random, -2.15, 2.15);
        const pz = cz + between(random, -2.15, 2.15);
        if (isGreenArea(px, pz, 2.78) && !hasNearbyObject(items, px, pz, 0.9, new Set(['house', 'bungalow', 'building', 'tower', 'kiosk', 'tree', 'palm', 'rock']))) {
          addItem(items, 'palm', random, px, pz, {
            width: 0.72, depth: 0.72, height: between(random, 2.55, 3.45),
            color: pick(random, ['#3d9662', '#4faa72', '#69b86d']),
            footprint: 0.44, requiredSize: 0.64, gain: 0.055, points: 10,
          });
        }
      }
      if (random() > 0.72) {
        const rx = cx + between(random, -2.1, 2.1);
        const rz = cz + between(random, -2.1, 2.1);
        if (isGreenArea(rx, rz, 2.78) && !hasNearbyObject(items, rx, rz, 0.72, new Set(['house', 'bungalow', 'building', 'tower', 'kiosk', 'tree', 'palm', 'rock']))) {
          addItem(items, 'rock', random, rx, rz, {
            width: between(random, 0.58, 1.05), depth: between(random, 0.54, 0.98), height: between(random, 0.42, 0.78),
            color: pick(random, ['#75838a', '#8c969a', '#6f787c', '#a39d90']),
            footprint: 0.36, requiredSize: 0.56, gain: 0.04, points: 7,
          });
        }
      }
    });
  });

  ROAD_COORDS.forEach((road) => {
    [-2.65, 2.65].forEach((offset) => {
      addItem(items, 'lamp', random, road + offset, road + (offset > 0 ? 2.0 : -2.0), {
        width: 0.16, depth: 0.16, height: 2.6, color: '#293a4a', footprint: 0.34, requiredSize: 0.48, gain: 0.045, points: 8,
      });
    });
  });

  // Slow, lane-aligned traffic. Cars stop when an edible wormhole approaches so players can catch them.
  for (let i = 0; i < 28; i += 1) {
    const x = between(random, -65, 65);
    const roadZ = pick(random, ROAD_COORDS);
    const lane = pick(random, [-0.82, 0.82]);
    const direction = random() > 0.5 ? 1 : -1;
    addItem(items, 'car', random, x, roadZ + lane, {
      width: between(random, 1.25, 1.6), depth: between(random, 0.62, 0.78), height: 0.55,
      color: pick(random, CAR_COLORS), rotationY: direction > 0 ? 0 : Math.PI,
      footprint: 0.82, requiredSize: 0.54, gain: 0.065, points: 20,
      moving: true, travelAxis: 'x', travelDirection: direction, trafficSpeed: between(random, 1.35, 2.05),
    });
  }
  for (let i = 0; i < 28; i += 1) {
    const roadX = pick(random, ROAD_COORDS);
    const z = between(random, -65, 65);
    const lane = pick(random, [-0.82, 0.82]);
    const direction = random() > 0.5 ? 1 : -1;
    addItem(items, 'car', random, roadX + lane, z, {
      width: between(random, 1.25, 1.6), depth: between(random, 0.62, 0.78), height: 0.55,
      color: pick(random, CAR_COLORS), rotationY: direction > 0 ? Math.PI / 2 : -Math.PI / 2,
      footprint: 0.82, requiredSize: 0.54, gain: 0.065, points: 20,
      moving: true, travelAxis: 'z', travelDirection: direction, trafficSpeed: between(random, 1.35, 2.05),
    });
  }

  // Tiny roadside market kiosks, extra bungalows, and a landmark skyline.
  const kioskSpots = [
    [-27.5, -14.2], [-17.5, 15.8], [-7.4, -24.0], [12.4, -14.0], [22.6, 15.4], [27.0, -4.2], [-4.0, 15.8], [15.8, 25.4],
  ];
  const nudgeInsideGreenPlot = (coordinate, clearance = 3.2) => {
    const nearestRoad = Math.round(coordinate / 10) * 10;
    const offset = coordinate - nearestRoad;
    return Math.abs(offset) >= clearance ? coordinate : nearestRoad + (offset < 0 ? -clearance : clearance);
  };
  kioskSpots.forEach(([x, z]) => {
    // Keep small market stalls just inside the plot line, not straddling pavement or road.
    const placedX = nudgeInsideGreenPlot(x);
    const placedZ = nudgeInsideGreenPlot(z);
    addItem(items, 'kiosk', random, placedX, placedZ, { width: 1.25, depth: 1.0, height: 1.0, color: pick(random, ['#f8c15c', '#f18d75', '#62c7ba', '#b9a1ed']), roofColor: pick(random, ['#f4f6fa', '#e76f51', '#36485b']), footprint: 0.7, requiredSize: 1.15, gain: 0.055, points: 14 });
  });
  // A tall, stepped Burj Khalifa-inspired landmark makes the skyline memorable.
  addItem(items, 'tower', random, 5.2, 5.4, { width: 2.8, depth: 2.8, height: 10.5, color: '#a9d8e8', roofColor: '#d9f4ff', footprint: 1.5, requiredSize: 3.15, gain: 0.28, points: 110 });
  [[-44, -4], [44, -44], [-4, 45], [28, 24], [-28, -34], [15, -48]].forEach(([x, z]) => {
    addItem(items, 'building', random, x, z, { width: 2.4, depth: 2.2, height: between(random, 4.2, 5.8), color: pick(random, BUILDING_COLORS), roofColor: '#d9e7ed', footprint: 1.25, requiredSize: 2.8, gain: 0.14, points: 45 });
  });

  // Waste bins, loose tyres and metal railings add small, swallowable street details.
  cellCenters.forEach((cx) => {
    cellCenters.forEach((cz) => {
      addItem(items, 'bin', random, cx + pick(random, [-2.72, 2.72]), cz + between(random, -1.45, 1.45), {
        width: 0.38, depth: 0.38, height: 0.62, color: pick(random, ['#367b5e', '#375f87', '#626d79']),
        footprint: 0.25, requiredSize: 0.48, gain: 0.035, points: 5,
      });
      if (random() > 0.68) addItem(items, 'tyre', random, cx + pick(random, [-2.58, 2.58]), cz + between(random, -1.4, 1.4), {
        width: 0.58, depth: 0.2, height: 0.58, color: '#171b22', footprint: 0.34, requiredSize: 0.46, gain: 0.04, points: 6,
      });
      // A few wooden logs are placed beside curbs, away from planted lawns and the moving lanes.
      if (random() > 0.82) addItem(items, 'log', random, cx + pick(random, [-2.58, 2.58]), cz + between(random, -1.5, 1.5), {
        width: between(random, 0.55, 0.9), depth: 0.24, height: 0.24, color: pick(random, ['#87603e', '#a97548', '#755033']),
        footprint: 0.32, requiredSize: 0.44, gain: 0.035, points: 6, rotationY: random() > 0.5 ? 0 : Math.PI / 2,
      });
      // Small fences sit around garden edges. Their individual bars remain static.
      if (random() > 0.72) addItem(items, 'railing', random, cx + pick(random, [-1.65, 1.65]), cz + 2.95, {
        width: 1.3, depth: 0.1, height: 0.68, color: '#303c49', rotationY: random() > 0.5 ? 0 : Math.PI / 2,
        footprint: 0.72, requiredSize: 1.4, gain: 0.05, points: 12,
      });
    });
  });

  // Tree-lined boulevards: spaced roadside trees create a deliberate town plan rather than
  // random greenery. Keep each tree clear of buildings, cars, lamps and other large props.
  treeLanePoints.forEach(({ x, z }) => {
    if (!isGreenArea(x, z, 2.78)) return;
    const blocked = items.some((item) => {
      if (!item.active || !['house', 'bungalow', 'building', 'tower', 'kiosk', 'car', 'tree', 'palm', 'person', 'lamp', 'rock'].includes(item.kind)) return false;
      const minDistance = Math.max(1.02, Number(item.footprint || 0.5) + 0.24);
      return Math.hypot(item.x - x, item.z - z) < minDistance;
    });
    if (blocked) return;
    addItem(items, 'tree', random, x, z, {
      width: 0.92, depth: 0.92, height: between(random, 2.05, 2.85),
      color: pick(random, ['#378852', '#459b60', '#59ad6e', '#70bd79']),
      footprint: 0.48, requiredSize: 0.58, gain: 0.055, points: 9,
    });
  });

  return items;
}

// Small generated surface maps add scan-inspired material breakup without shipping heavy,
// high-poly photo assets. These remain stylised/cartoon PBR materials, generated once and shared.
const SURFACE_TEXTURES = new Map();
function getSurfaceTexture(surface) {
  if (typeof document === 'undefined') return null;
  if (SURFACE_TEXTURES.has(surface)) return SURFACE_TEXTURES.get(surface);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) return null;
  const seeds = { plaster: 103, roof: 233, paint: 357, asphalt: 499, grass: 643, stone: 809 };
  const random = seededRandom(seeds[surface] || 97);
  context.fillStyle = '#e4e2dc';
  context.fillRect(0, 0, 256, 256);
  if (surface === 'facade') {
    // Shared architectural atlas: concrete reveals, recessed glazing,
    // mullions and occasional warm interior windows without extra meshes.
    const wall = context.createLinearGradient(0, 0, 256, 0);
    wall.addColorStop(0, '#8799a3');
    wall.addColorStop(0.48, '#d5dadd');
    wall.addColorStop(1, '#71848f');
    context.fillStyle = wall;
    context.fillRect(0, 0, 256, 256);
    for (let row = 0; row < 5; row += 1) {
      const y = row * 51.2;
      context.fillStyle = 'rgba(28,43,54,0.28)';
      context.fillRect(0, y, 256, 3);
      context.fillStyle = 'rgba(255,255,255,0.28)';
      context.fillRect(0, y + 4, 256, 2);
      for (let column = 0; column < 4; column += 1) {
        const x = column * 64 + 9;
        const windowY = y + 10;
        const lit = random() > 0.79;
        context.fillStyle = '#334754';
        context.fillRect(x - 3, windowY - 3, 49, 33);
        const glass = context.createLinearGradient(x, windowY, x + 43, windowY + 28);
        glass.addColorStop(0, lit ? '#b9a77e' : '#82b5c9');
        glass.addColorStop(0.36, lit ? '#6c6b5e' : '#416b80');
        glass.addColorStop(1, '#172f43');
        context.fillStyle = glass;
        context.fillRect(x, windowY, 43, 27);
        context.fillStyle = 'rgba(235,250,255,0.34)';
        context.fillRect(x + 3, windowY + 2, 2, 23);
        context.fillRect(x + 21, windowY, 2, 27);
        context.fillStyle = 'rgba(17,32,43,0.62)';
        context.fillRect(x, windowY + 13, 43, 2);
        context.fillStyle = 'rgba(245,250,250,0.48)';
        context.fillRect(x - 3, windowY + 30, 49, 3);
      }
    }
    context.fillStyle = 'rgba(244,248,246,0.35)';
    for (let x = 0; x <= 256; x += 64) context.fillRect(x, 0, 4, 256);
    context.fillStyle = 'rgba(30,49,61,0.12)';
    for (let x = 32; x < 256; x += 64) context.fillRect(x, 0, 2, 256);
  } else if (surface === 'roof') {
    for (let row = 0; row < 17; row += 1) {
      const y = row * 16;
      const start = row % 2 ? -12 : 0;
      for (let x = start; x < 272; x += 27) {
        const shade = 186 + Math.floor(random() * 50);
        context.fillStyle = `rgb(${shade},${shade},${shade})`;
        context.fillRect(x + 1, y + 1, 25, 13);
        context.fillStyle = 'rgba(35,35,35,0.12)';
        context.fillRect(x + 1, y + 13, 25, 2);
        context.fillStyle = 'rgba(255,255,255,0.13)';
        context.fillRect(x + 2, y + 2, 23, 1);
      }
    }
  } else {
    const count = surface === 'asphalt' || surface === 'grass' ? 12000 : 6400;
    for (let i = 0; i < count; i += 1) {
      const shade = 175 + Math.floor(random() * 76);
      const alpha = 0.025 + random() * (surface === 'asphalt' ? 0.12 : 0.065);
      context.fillStyle = `rgba(${shade},${shade},${shade},${alpha})`;
      const radius = surface === 'asphalt' ? 0.45 + random() * 1.3 : 0.35 + random() * 0.9;
      context.fillRect(random() * 256, random() * 256, radius, radius);
    }
    if (surface === 'plaster') {
      for (let y = 20; y < 256; y += 32) {
        context.fillStyle = 'rgba(45,45,45,0.035)';
        context.fillRect(0, y, 256, 1);
      }
    }
    if (surface === 'grass') {
      for (let i = 0; i < 80; i += 1) {
        context.fillStyle = `rgba(85,85,85,${0.025 + random() * 0.05})`;
        context.beginPath();
        context.ellipse(random() * 256, random() * 256, 2 + random() * 7, 2 + random() * 5, random() * Math.PI, 0, Math.PI * 2);
        context.fill();
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 2;
  texture.needsUpdate = true;
  SURFACE_TEXTURES.set(surface, texture);
  return texture;
}

const SHARED_BOX_GEOMETRY = new THREE.BoxGeometry(1, 1, 1);
const SHARED_BEVELED_BOX_GEOMETRY = (() => {
  const shape = new THREE.Shape();
  const radius = 0.075;
  shape.moveTo(-0.5 + radius, -0.5);
  shape.lineTo(0.5 - radius, -0.5);
  shape.quadraticCurveTo(0.5, -0.5, 0.5, -0.5 + radius);
  shape.lineTo(0.5, 0.5 - radius);
  shape.quadraticCurveTo(0.5, 0.5, 0.5 - radius, 0.5);
  shape.lineTo(-0.5 + radius, 0.5);
  shape.quadraticCurveTo(-0.5, 0.5, -0.5, 0.5 - radius);
  shape.lineTo(-0.5, -0.5 + radius);
  shape.quadraticCurveTo(-0.5, -0.5, -0.5 + radius, -0.5);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.94, steps: 1, bevelEnabled: true, bevelSegments: 2,
    bevelSize: 0.018, bevelThickness: 0.018, curveSegments: 4,
  });
  geometry.translate(0, 0, -0.47);
  geometry.computeVertexNormals();
  return geometry;
})();
const SHARED_BOX_MATERIALS = new Map();
function getSharedBoxMaterial(color, surface = 'plain') {
  const key = `${String(color || '#ffffff')}:${surface}`;
  if (!SHARED_BOX_MATERIALS.has(key)) {
    const options = {
      color: String(color || '#ffffff'),
      roughness: surface === 'paint' ? 0.31 : surface === 'glass' ? 0.19 : surface === 'facade' ? 0.72 : surface === 'roof' ? 0.82 : 0.9,
      metalness: surface === 'paint' ? 0.18 : surface === 'glass' ? 0.28 : surface === 'facade' ? 0.08 : surface === 'stone' ? 0.04 : 0.02,
    };
    const texture = ['plain', 'glass'].includes(surface) ? null : getSurfaceTexture(surface);
    if (texture) options.map = texture;
    const material = surface === 'paint' || surface === 'glass' || surface === 'facade'
      ? new THREE.MeshPhysicalMaterial({
        ...options,
        clearcoat: surface === 'glass' ? 0.92 : surface === 'facade' ? 0.12 : 0.58,
        clearcoatRoughness: surface === 'glass' ? 0.1 : surface === 'facade' ? 0.42 : 0.22,
      })
      : new THREE.MeshStandardMaterial(options);
    SHARED_BOX_MATERIALS.set(key, material);
  }
  return SHARED_BOX_MATERIALS.get(key);
}

function Box({ position, size, color, material = null, surface = 'plain', rotation = [0, 0, 0], castShadow = false, receiveShadow = false, beveled = false }) {
  return (
    <mesh position={position} rotation={rotation} scale={size} castShadow={castShadow} receiveShadow={receiveShadow} dispose={null}>
      <primitive object={beveled ? SHARED_BEVELED_BOX_GEOMETRY : SHARED_BOX_GEOMETRY} attach="geometry" />
      {material || <primitive object={getSharedBoxMaterial(color, surface)} attach="material" />}
    </mesh>
  );
}

const CityObject = React.memo(function CityObject({ item, highQuality = false }) {
  const groupRef = useRef(null);
  const keepGroup = useCallback((node) => {
    groupRef.current = node;
    item.group = node;
  }, [item]);
  const castBuildingShadow = highQuality && ['building', 'house', 'bungalow', 'tower'].includes(item.kind);

  useEffect(() => () => {
    if (item.group === groupRef.current) item.group = null;
  }, [item]);

  let content = null;
  if (item.kind === 'building') {
    content = (
      <>
        <Box position={[0, item.height / 2, 0]} size={[item.width, item.height, item.depth]} color={item.color} surface="facade" beveled castShadow={castBuildingShadow} receiveShadow={castBuildingShadow} />
        <Box position={[0, item.height + 0.06, 0]} size={[item.width + 0.16, 0.13, item.depth + 0.16]} color={item.roofColor} surface="roof" beveled castShadow={castBuildingShadow} receiveShadow={castBuildingShadow} />
        <Box position={[item.width * 0.25, item.height + 0.17, -item.depth * 0.18]} size={[0.34, 0.20, 0.30]} color="#89969b" beveled />
        <Box position={[-item.width * 0.23, item.height + 0.17, -item.depth * 0.18]} size={[0.22, 0.20, 0.22]} color="#667984" beveled />
        <Box position={[0, 0.4, item.depth / 2 + 0.014]} size={[0.24, 0.42, 0.03]} color="#855d46" beveled />
      </>
    );
  } else if (item.kind === 'house') {
    content = (
      <>
        {/* Grounded foundation and textured-looking facade layers add depth without image textures. */}
        <Box position={[0, 0.08, 0]} size={[item.width + 0.12, 0.16, item.depth + 0.12]} color="#b9b6a9" surface="stone" castShadow={castBuildingShadow} />
        <Box position={[0, item.height / 2 + 0.05, 0]} size={[item.width, item.height, item.depth]} color={item.color} surface="plaster" beveled castShadow={castBuildingShadow} receiveShadow={castBuildingShadow} />
        {/* Two pitched roof slabs make a gable roof rather than a simple pyramid. */}
        <Box position={[0, item.height + 0.21, item.depth * 0.205]} size={[item.width + 0.22, 0.13, item.depth * 0.61]} color={item.roofColor} surface="roof" rotation={[0.48, 0, 0]} castShadow={castBuildingShadow} receiveShadow={castBuildingShadow} />
        <Box position={[0, item.height + 0.21, -item.depth * 0.205]} size={[item.width + 0.22, 0.13, item.depth * 0.61]} color={item.roofColor} surface="roof" rotation={[-0.48, 0, 0]} castShadow={castBuildingShadow} receiveShadow={castBuildingShadow} />
        <Box position={[0, 0.08, item.depth / 2 + 0.11]} size={[item.width * 0.68, 0.12, 0.22]} color="#d6d0c5" />
        {/* Dark window surrounds with smaller blue glass panes. */}
        {[-1, 1].map((side) => <React.Fragment key={`front-window-${side}`}>
          <Box position={[side * item.width * 0.25, item.height * 0.62, item.depth / 2 + 0.02]} size={[0.34, 0.33, 0.035]} color="#334d5b" />
          <Box position={[side * item.width * 0.25, item.height * 0.62, item.depth / 2 + 0.043]} size={[0.255, 0.25, 0.018]} color="#8fd5e9" />
          {highQuality && <Box position={[side * item.width * 0.25, item.height * 0.62, item.depth / 2 + 0.055]} size={[0.025, 0.25, 0.012]} color="#e0e5db" />}
        </React.Fragment>)}
        <Box position={[0, 0.40, item.depth / 2 + 0.028]} size={[0.27, 0.62, 0.05]} color="#80583f" />
        <Box position={[0, 0.73, item.depth / 2 + 0.056]} size={[0.035, 0.035, 0.015]} color="#edcf7b" />
        {highQuality && <>
          <Box position={[item.width * 0.28, item.height + 0.39, -item.depth * 0.18]} size={[0.18, 0.5, 0.18]} color="#b9c0bd" castShadow />
          <Box position={[0, item.height * 0.30, -item.depth / 2 - 0.018]} size={[0.35, 0.27, 0.025]} color="#8fcfe5" />
          <Box position={[0, 0.17, item.depth / 2 + 0.12]} size={[item.width * 0.7, 0.05, 0.28]} color="#8c8c81" />
        </>}
      </>
    );
  } else if (item.kind === 'bungalow') {
    content = (
      <>
        <Box position={[0, item.height / 2, 0]} size={[item.width, item.height, item.depth]} color={item.color} surface="plaster" beveled castShadow={castBuildingShadow} receiveShadow={castBuildingShadow} />
        <Box position={[0, item.height + 0.06, 0]} size={[item.width + 0.18, 0.12, item.depth + 0.18]} color={item.roofColor} surface="roof" castShadow={castBuildingShadow} receiveShadow={castBuildingShadow} />
        {highQuality && <Box position={[0, item.height + 0.14, 0]} size={[item.width + 0.2, 0.045, item.depth + 0.2]} color="#e3dfd2" />}
        <Box position={[0, 0.36, item.depth / 2 + 0.016]} size={[0.27, 0.58, 0.04]} color="#8c6248" />
        {[-1, 1].map((side) => <Box key={side} position={[side * item.width * 0.28, item.height * 0.62, item.depth / 2 + 0.015]} size={[0.26, 0.25, 0.025]} color="#91dcf2" />)}
      </>
    );
  } else if (item.kind === 'kiosk') {
    content = (
      <>
        <Box position={[0, item.height / 2, 0]} size={[item.width, item.height, item.depth]} color={item.color} surface="plaster" beveled castShadow={castBuildingShadow} receiveShadow={castBuildingShadow} />
        <Box position={[0, item.height + 0.08, 0]} size={[item.width + 0.16, 0.16, item.depth + 0.16]} color={item.roofColor} surface="roof" beveled />
        <Box position={[0, item.height * 0.62, item.depth / 2 + 0.018]} size={[item.width * 0.66, 0.22, 0.035]} color="#fff1c7" />
        <Box position={[0, 0.22, item.depth / 2 + 0.02]} size={[item.width * 0.7, 0.36, 0.035]} color="#72543f" />
        <Box position={[0, item.height + 0.2, 0]} size={[item.width * 0.58, 0.07, item.depth * 0.6]} color="#fff0c8" />
        {/* A projecting striped-style canopy and bright fascia make the kiosk read as a game shop. */}
        <Box position={[0, item.height * 0.78, item.depth / 2 + 0.19]} size={[item.width * 1.18, 0.13, 0.48]} color={item.roofColor} surface="roof" rotation={[-0.12, 0, 0]} beveled castShadow={castBuildingShadow} />
        <Box position={[0, item.height * 0.69, item.depth / 2 + 0.42]} size={[item.width * 1.08, 0.12, 0.055]} color="#fff1c7" beveled />
        <Box position={[-item.width * 0.34, item.height * 0.69, item.depth / 2 + 0.455]} size={[0.035, 0.12, 0.018]} color="#e86b62" />
        <Box position={[item.width * 0.34, item.height * 0.69, item.depth / 2 + 0.455]} size={[0.035, 0.12, 0.018]} color="#e86b62" />
      </>
    );
  } else if (item.kind === 'tower') {
    // Keep facade glass and cornices on the same axis as each stepped tower tier.
    const tiers = [
      { y: 1.05, w: 2.8, h: 2.1 }, { y: 2.75, w: 2.25, h: 1.6 },
      { y: 4.15, w: 1.8, h: 1.25 }, { y: 5.35, w: 1.4, h: 1.1 },
      { y: 6.35, w: 1.05, h: 0.9 }, { y: 7.15, w: 0.76, h: 0.72 },
      { y: 7.8, w: 0.5, h: 0.58 }, { y: 8.35, w: 0.3, h: 0.5 },
    ];
    content = (
      <>
        {tiers.map((tier, index) => (
          <React.Fragment key={index}>
            <Box
              position={[0, tier.y, 0]}
              size={[tier.w, tier.h, tier.w]}
              color={index % 2 ? '#d4edf4' : item.color}
              surface="facade"
              beveled
              castShadow={castBuildingShadow}
              receiveShadow={castBuildingShadow}
              rotation={[0, 0, 0]}
            />
            {/* A bold upper cornice separates each stepped tier. */}
            <Box
              position={[0, tier.y + tier.h * 0.49, 0]}
              size={[tier.w + 0.08, 0.065, tier.w + 0.08]}
              color={index === 0 ? '#ffc857' : index % 2 ? '#5bdbf4' : '#f4f0df'}
              beveled
            />
            {/* Deep blue glass bay with three bright panes on the front face. */}
            <Box
              position={[0, tier.y, tier.w / 2 + 0.025]}
              size={[tier.w * 0.76, tier.h * 0.48, 0.045]}
              color="#234b61"
              surface="glass"
              beveled
            />
            {[-1, 0, 1].map((pane) => (
              <Box
                key={pane}
                position={[pane * tier.w * 0.22, tier.y, tier.w / 2 + 0.054]}
                size={[tier.w * 0.16, tier.h * 0.34, 0.022]}
                color={index % 2 ? '#a5e9f4' : '#71cde8'}
                surface="glass"
                beveled
              />
            ))}
            <Box
              position={[0, tier.y - tier.h * 0.34, tier.w / 2 + 0.052]}
              size={[tier.w * 0.78, 0.055, 0.035]}
              color="#fff0c5"
              beveled
            />
          </React.Fragment>
        ))}
        {/* Faceted crown and luminous beacon finish the skyline landmark. */}
        <mesh position={[0, 8.92, 0]} rotation={[0, Math.PI / 4, 0]} castShadow={castBuildingShadow}>
          <coneGeometry args={[0.42, 0.72, 4, 1]} />
          <meshStandardMaterial color="#f0c56a" roughness={0.52} metalness={0.12} />
        </mesh>
        <mesh position={[0, 9.45, 0]}>
          <cylinderGeometry args={[0.055, 0.11, 0.82, 8]} />
          <meshStandardMaterial color="#e7f8fa" emissive="#66dcf4" emissiveIntensity={0.24} metalness={0.38} roughness={0.3} />
        </mesh>
        <mesh position={[0, 9.88, 0]}>
          <sphereGeometry args={[0.12, 12, 8]} />
          <meshStandardMaterial color="#78e6f5" emissive="#46d9f4" emissiveIntensity={0.9} />
        </mesh>
      </>
    );
  } else if (item.kind === 'tree') {
    content = (
      <mesh position={[0, 0.52, 0]} castShadow={highQuality}>
        <cylinderGeometry args={[0.13, 0.19, 1.04, 8]} />
        <meshStandardMaterial color="#765039" roughness={1} />
      </mesh>
    );
  } else if (item.kind === 'person') {
    content = (
      <group>
        <mesh position={[0, 0.92, 0]} castShadow={castBuildingShadow}>
          <capsuleGeometry args={[0.145, 0.38, 3, 6]} />
          <meshStandardMaterial color={item.color} roughness={0.86} />
        </mesh>
        <mesh position={[0, 1.25, 0.018]} castShadow={castBuildingShadow}>
          <sphereGeometry args={[0.135, highQuality ? 10 : 7, highQuality ? 8 : 5]} />
          <meshStandardMaterial color={item.roofColor} roughness={0.88} />
        </mesh>
        <mesh position={[-0.075, 0.28, 0]} rotation={[0, 0, 0.035]}>
          <capsuleGeometry args={[0.055, 0.35, 2, 5]} />
          <meshStandardMaterial color="#273644" roughness={0.95} />
        </mesh>
        <mesh position={[0.075, 0.28, 0]} rotation={[0, 0, -0.035]}>
          <capsuleGeometry args={[0.055, 0.35, 2, 5]} />
          <meshStandardMaterial color="#273644" roughness={0.95} />
        </mesh>
        <mesh position={[-0.205, 0.91, 0]} rotation={[0, 0, -0.22]}>
          <capsuleGeometry args={[0.045, 0.29, 2, 5]} />
          <meshStandardMaterial color={item.color} roughness={0.9} />
        </mesh>
        <mesh position={[0.205, 0.91, 0]} rotation={[0, 0, 0.22]}>
          <capsuleGeometry args={[0.045, 0.29, 2, 5]} />
          <meshStandardMaterial color={item.color} roughness={0.9} />
        </mesh>
      </group>
    );
  } else if (item.kind === 'palm') {
    const fronds = Array.from({ length: 7 }, (_, index) => (index / 7) * Math.PI * 2);
    content = (
      <group>
        <mesh position={[0, item.height * 0.43, 0]} rotation={[0, 0, -0.055]} castShadow={castBuildingShadow}>
          <cylinderGeometry args={[0.075, 0.16, item.height * 0.86, 7]} />
          <meshStandardMaterial color="#896142" roughness={1} />
        </mesh>
        <mesh position={[0, item.height * 0.84, 0]}>
          <sphereGeometry args={[0.22, 7, 5]} />
          <meshStandardMaterial color="#4eae5d" emissive="#174b22" emissiveIntensity={0.16} roughness={0.92} />
        </mesh>
        {fronds.map((angle) => <mesh key={angle} position={[Math.cos(angle) * 0.34, item.height * 0.84, Math.sin(angle) * 0.34]} rotation={[Math.cos(angle) * 0.78, -angle, Math.sin(angle) * 0.78]}>
          <coneGeometry args={[0.16, 1.38, 5]} />
          <meshStandardMaterial color="#58c96b" emissive="#174b25" emissiveIntensity={0.24} roughness={0.84} side={THREE.DoubleSide} />
        </mesh>)}
      </group>
    );
  } else if (item.kind === 'rock') {
    content = (
      <group>
        <mesh position={[0, item.height * 0.35, 0]} scale={[item.width * 0.63, item.height * 0.48, item.depth * 0.62]} rotation={[0.08, item.randomSeed * 2.5, -0.04]} castShadow={castBuildingShadow}>
          <dodecahedronGeometry args={[1, 0]} />
          <meshStandardMaterial color={item.color} roughness={1} flatShading />
        </mesh>
        {highQuality && <mesh position={[item.width * 0.28, item.height * 0.22, item.depth * 0.11]} scale={[item.width * 0.25, item.height * 0.22, item.depth * 0.25]}>
          <dodecahedronGeometry args={[1, 0]} />
          <meshStandardMaterial color="#89949a" roughness={1} flatShading />
        </mesh>}
      </group>
    );
  } else if (item.kind === 'lamp') {
    content = (
      <>
        <mesh position={[0, 1.2, 0]}>
          <cylinderGeometry args={[0.055, 0.075, 2.4, 6]} />
          <meshStandardMaterial color={item.color} metalness={0.45} roughness={0.55} />
        </mesh>
        <mesh position={[0.16, 2.38, 0]}>
          <boxGeometry args={[0.38, 0.16, 0.22]} />
          <meshStandardMaterial color="#ffe6a1" emissive="#ffdb8a" emissiveIntensity={0.15} />
        </mesh>
      </>
    );
  } else if (item.kind === 'car') {
    content = (
      <>
        <Box position={[0, 0.29, 0]} size={[item.width, 0.34, item.depth]} color={item.color} surface="paint" beveled castShadow={highQuality} />
        <Box position={[-0.035, 0.51, 0]} size={[item.width * 0.55, 0.27, item.depth * 0.76]} color="#29485a" surface="glass" beveled />
        <Box position={[-0.035, 0.66, 0]} size={[item.width * 0.39, 0.055, item.depth * 0.69]} color={item.color} surface="paint" beveled />
        <Box position={[item.width * 0.34, 0.31, 0]} size={[0.055, 0.09, item.depth * 0.38]} color="#1c2b36" beveled />
        <Box position={[item.width * 0.49, 0.31, 0]} size={[0.035, 0.12, item.depth * 0.42]} color="#ffe9ab" />
        <Box position={[-item.width * 0.49, 0.31, 0]} size={[0.035, 0.12, item.depth * 0.42]} color="#ff6868" />
        <Box position={[0, 0.19, item.depth * 0.5 + 0.025]} size={[item.width * 0.72, 0.075, 0.07]} color="#303b43" beveled />
        <Box position={[0, 0.19, -item.depth * 0.5 - 0.025]} size={[item.width * 0.72, 0.075, 0.07]} color="#303b43" beveled />
        {highQuality && [-1, 1].map((side) => (
          <Box key={side} position={[-0.04, 0.54, side * (item.depth * 0.48)]} size={[0.13, 0.075, 0.11]} color="#243d4c" surface="glass" beveled />
        ))}
        {[-1, 1].map((side) => [-1, 1].map((front) => (
          <React.Fragment key={`${side}-${front}`}>
            <mesh position={[front * item.width * 0.31, 0.19, side * item.depth * 0.48]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.15, 0.15, 0.1, highQuality ? 20 : 12]} />
              <meshStandardMaterial color="#171b22" roughness={0.92} metalness={0.02} />
            </mesh>
            {highQuality && <mesh position={[front * item.width * 0.31, 0.19, side * (item.depth * 0.48 + 0.055)]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.082, 0.082, 0.018, 16]} />
              <meshStandardMaterial color="#aab8c0" metalness={0.78} roughness={0.24} />
            </mesh>}
          </React.Fragment>
        )))}
      </>
    );
  } else if (item.kind === 'bin') {
    content = (
      <>
        <mesh position={[0, item.height * 0.45, 0]}>
          <cylinderGeometry args={[item.width * 0.48, item.width * 0.56, item.height * 0.86, 8]} />
          <meshStandardMaterial color={item.color} roughness={0.72} metalness={0.18} />
        </mesh>
        <Box position={[0, item.height * 0.92, 0]} size={[item.width * 1.12, 0.08, item.depth * 1.12]} color="#252e37" />
        <Box position={[0, item.height * 0.6, item.depth * 0.52]} size={[item.width * 0.33, 0.12, 0.025]} color="#1a252b" />
      </>
    );
  } else if (item.kind === 'tyre') {
    content = (
      <>
        <mesh position={[0, item.height / 2, 0]} rotation={[0, 0, 0]}>
          <torusGeometry args={[0.22, 0.09, 7, 12]} />
          <meshStandardMaterial color="#15191e" roughness={1} />
        </mesh>
        <mesh position={[0, item.height / 2, 0]}>
          <cylinderGeometry args={[0.12, 0.12, 0.12, 12]} />
          <meshStandardMaterial color="#68717b" metalness={0.25} roughness={0.75} />
        </mesh>
      </>
    );
  } else if (item.kind === 'log') {
    content = (
      <group position={[0, 0.14, 0]} rotation={[0, 0, Math.PI / 2]}>
        <mesh castShadow={false}>
          <cylinderGeometry args={[0.13, 0.15, item.width, 9, 1]} />
          <meshStandardMaterial color={item.color} roughness={0.94} flatShading />
        </mesh>
        {[-1, 1].map((side) => <mesh key={side} position={[0, side * item.width * 0.5, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.125, 9]} />
          <meshStandardMaterial color="#d1a476" roughness={1} side={THREE.DoubleSide} />
        </mesh>)}
      </group>
    );
  } else if (item.kind === 'railing') {
    const bars = [-0.45, -0.15, 0.15, 0.45];
    content = (
      <>
        <Box position={[0, item.height * 0.86, 0]} size={[item.width, 0.055, item.depth]} color={item.color} />
        <Box position={[0, item.height * 0.12, 0]} size={[item.width, 0.055, item.depth]} color={item.color} />
        {bars.map((x) => <Box key={x} position={[x * item.width, item.height * 0.49, 0]} size={[0.045, item.height * 0.72, item.depth]} color={item.color} />)}
        {[-0.49, 0.49].map((x) => <Box key={`post-${x}`} position={[x * item.width, item.height * 0.5, 0]} size={[0.09, item.height, item.depth * 1.35]} color="#202b36" />)}
      </>
    );
  }

  return (
    <group ref={keepGroup} position={[item.x, 0.02, item.z]} rotation={[0, item.rotationY, 0]}>
      {content}
    </group>
  );
});

// Apply every shared detail through its owning object's live transform.
// This keeps decorations attached while an object sinks, is culled or is restored.
function swallowableTransformKey(item) {
  const group = item.group;
  if (!group) return 'no-group';
  return [group.visible ? 1 : 0, item.active ? 1 : 0, item.sinking ? 1 : 0,
    group.position.x, group.position.y, group.position.z,
    group.rotation.x, group.rotation.y, group.rotation.z,
    group.scale.x, group.scale.y, group.scale.z].join('|');
}
function writeSwallowableInstance(mesh, index, item, position, rotation, scale, dummy, matrix) {
  const group = item.group;
  if (!group) return;
  group.updateMatrix();
  dummy.position.set(position[0], position[1], position[2]);
  dummy.rotation.set(0, rotation || 0, 0);
  if (group.visible && item.active) dummy.scale.set(scale[0], scale[1], scale[2]);
  else dummy.scale.set(0, 0, 0);
  dummy.updateMatrix();
  matrix.multiplyMatrices(group.matrix, dummy.matrix);
  mesh.setMatrixAt(index, matrix);
}
function groupInstancesByItem(entries) {
  const grouped = new Map();
  entries.forEach((entry, index) => {
    if (!grouped.has(entry.item)) grouped.set(entry.item, []);
    grouped.get(entry.item).push({ ...entry, index });
  });
  return grouped;
}

// Shared, instanced facade details: thousands of windows are drawn in only a few batches.
const InstancedBuildingWindows = React.memo(function InstancedBuildingWindows({ items }) {
  const frameRef = useRef(null), glassRef = useRef(null), mullionRef = useRef(null);
  const geometry = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const frameMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: '#263f52', roughness: 0.78, metalness: 0.08 }), []);
  const glassMaterial = useMemo(() => new THREE.MeshPhysicalMaterial({
    color: '#9ce8f7', roughness: 0.2, metalness: 0.12, clearcoat: 0.9,
    clearcoatRoughness: 0.14, emissive: '#1b6079', emissiveIntensity: 0.12,
  }), []);
  const mullionMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: '#e4f7f6', roughness: 0.5, metalness: 0.04 }), []);
  const windows = useMemo(() => {
    const output = [];
    items.filter((item) => item.kind === 'building').forEach((item) => {
      const rows = Math.max(2, Math.min(4, Math.floor(item.height / 0.82)));
      const faces = [
        { nx: 0, nz: 1, yaw: 0, axis: 'x', extent: item.width },
        { nx: 0, nz: -1, yaw: Math.PI, axis: 'x', extent: item.width },
        { nx: 1, nz: 0, yaw: Math.PI / 2, axis: 'z', extent: item.depth },
        { nx: -1, nz: 0, yaw: -Math.PI / 2, axis: 'z', extent: item.depth },
      ];
      faces.forEach((face) => {
        const columns = Math.max(2, Math.min(3, Math.floor(face.extent / 0.7)));
        for (let row = 0; row < rows; row += 1) {
          const y = 0.56 + ((row + 0.5) / rows) * (item.height - 0.56) - 0.02;
          for (let column = 0; column < columns; column += 1) {
            const along = -face.extent / 2 + ((column + 1) / (columns + 1)) * face.extent;
            const x = face.axis === 'x' ? along : face.nx * item.width / 2;
            const z = face.axis === 'x' ? face.nz * item.depth / 2 : along;
            output.push({
              item, frame: [x + face.nx * 0.035, y, z + face.nz * 0.035],
              glass: [x + face.nx * 0.064, y, z + face.nz * 0.064], rotation: face.yaw,
            });
          }
        }
      });
    });
    return output;
  }, [items]);
  const grouped = useMemo(() => groupInstancesByItem(windows), [windows]);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const lastState = useRef(new Map());
  useEffect(() => {
    if (frameRef.current) frameRef.current.count = windows.length;
    if (glassRef.current) glassRef.current.count = windows.length;
    if (mullionRef.current) mullionRef.current.count = windows.length;
  }, [windows]);
  useFrame(() => {
    const frames = frameRef.current, glass = glassRef.current, mullions = mullionRef.current;
    if (!frames || !glass || !mullions) return;
    let changed = false;
    for (const [item, entries] of grouped) {
      if (!item.group) continue;
      const signature = swallowableTransformKey(item);
      if (lastState.current.get(item) === signature) continue;
      lastState.current.set(item, signature);
      for (const entry of entries) {
        writeSwallowableInstance(frames, entry.index, item, entry.frame, entry.rotation, [0.43, 0.49, 0.055], dummy, matrix);
        writeSwallowableInstance(glass, entry.index, item, entry.glass, entry.rotation, [0.34, 0.38, 0.018], dummy, matrix);
        writeSwallowableInstance(mullions, entry.index, item, entry.glass, entry.rotation, [0.022, 0.38, 0.022], dummy, matrix);
      }
      changed = true;
    }
    if (changed) {
      frames.instanceMatrix.needsUpdate = true;
      glass.instanceMatrix.needsUpdate = true;
      mullions.instanceMatrix.needsUpdate = true;
    }
  });
  if (!windows.length) return null;
  return <>
    <instancedMesh ref={frameRef} args={[geometry, frameMaterial, windows.length]} frustumCulled={false} />
    <instancedMesh ref={glassRef} args={[geometry, glassMaterial, windows.length]} frustumCulled={false} />
    <instancedMesh ref={mullionRef} args={[geometry, mullionMaterial, windows.length]} frustumCulled={false} />
  </>;
});

// Stylised balconies and rooftop equipment give apartment blocks a recognisable game-city silhouette.
// Every detail is instanced into a handful of batches so the added geometry remains inexpensive.
const InstancedBuildingAccents = React.memo(function InstancedBuildingAccents({ items, enabled = true }) {
  const platformRef = useRef(null), railRef = useRef(null), postRef = useRef(null), roofUnitRef = useRef(null), roofVentRef = useRef(null);
  const geometry = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const platformMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: '#e9e5d9', roughness: 0.82 }), []);
  const railMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: '#f6f3e9', roughness: 0.58, metalness: 0.04 }), []);
  const postMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: '#78949a', roughness: 0.68, metalness: 0.12 }), []);
  const roofUnitMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: '#dce8e8', roughness: 0.76, metalness: 0.08 }), []);
  const roofVentMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: '#526b78', roughness: 0.8, metalness: 0.12 }), []);
  const details = useMemo(() => {
    const platforms = [], rails = [], posts = [], roofUnits = [], roofVents = [];
    if (!enabled) return { platforms, rails, posts, roofUnits, roofVents };
    const buildings = items.filter((item) => item.kind === 'building');
    buildings.forEach((item, buildingIndex) => {
      const faces = [
        { nx: 0, nz: 1, yaw: 0, axis: 'x', extent: item.width, depth: item.depth },
        { nx: 0, nz: -1, yaw: Math.PI, axis: 'x', extent: item.width, depth: item.depth },
        { nx: 1, nz: 0, yaw: Math.PI / 2, axis: 'z', extent: item.depth, depth: item.width },
        { nx: -1, nz: 0, yaw: -Math.PI / 2, axis: 'z', extent: item.depth, depth: item.width },
      ];
      const levels = Math.max(1, Math.min(3, Math.floor((item.height - 0.45) / 0.9)));
      for (let level = 0; level < levels; level += 1) {
        const y = 0.64 + level * ((item.height - 0.92) / Math.max(1, levels)) - 0.02;
        faces.forEach((face, faceIndex) => {
          if (faceIndex >= 2 && (level + buildingIndex) % 2 !== 0) return;
          const along = ((level + faceIndex + buildingIndex) % 2 === 0 ? -1 : 1) * face.extent * 0.19;
          const offset = face.depth / 2 + 0.12;
          const x = face.axis === 'x' ? along : face.nx * offset;
          const z = face.axis === 'x' ? face.nz * offset : along;
          platforms.push({ item, position: [x, y, z], rotation: face.yaw, scale: [0.62, 0.085, 0.30] });
          rails.push({ item, position: [x + face.nx * 0.14, y + 0.16, z + face.nz * 0.14], rotation: face.yaw, scale: [0.62, 0.045, 0.045] });
          [-1, 1].forEach((side) => {
            const alongPost = along + side * 0.275;
            const postX = face.axis === 'x' ? alongPost : face.nx * (offset + 0.14);
            const postZ = face.axis === 'x' ? face.nz * (offset + 0.14) : alongPost;
            posts.push({ item, position: [postX, y + 0.075, postZ], rotation: face.yaw, scale: [0.045, 0.20, 0.045] });
          });
        });
      }
      [-1, 1].forEach((side) => {
        const x = side * item.width * 0.25, z = -item.depth * 0.17;
        roofUnits.push({ item, position: [x, item.height + 0.22, z], rotation: 0, scale: [0.30, 0.22, 0.29] });
        roofVents.push({ item, position: [x, item.height + 0.22, z + item.depth * 0.15], rotation: 0, scale: [0.18, 0.12, 0.025] });
      });
    });
    return { platforms, rails, posts, roofUnits, roofVents };
  }, [items, enabled]);
  const batches = useMemo(() => [
    { ref: platformRef, entries: groupInstancesByItem(details.platforms) },
    { ref: railRef, entries: groupInstancesByItem(details.rails) },
    { ref: postRef, entries: groupInstancesByItem(details.posts) },
    { ref: roofUnitRef, entries: groupInstancesByItem(details.roofUnits) },
    { ref: roofVentRef, entries: groupInstancesByItem(details.roofVents) },
  ], [details]);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const lastState = useRef(new Map());
  useEffect(() => {
    const counts = [details.platforms.length, details.rails.length, details.posts.length, details.roofUnits.length, details.roofVents.length];
    [platformRef, railRef, postRef, roofUnitRef, roofVentRef].forEach((ref, index) => {
      if (ref.current) ref.current.count = counts[index];
    });
  }, [details]);
  useFrame(() => {
    let changed = false;
    batches.forEach((batch, batchIndex) => {
      const mesh = batch.ref.current;
      if (!mesh) return;
      for (const [item, entries] of batch.entries) {
        if (!item.group) continue;
        const signature = `${batchIndex}:${swallowableTransformKey(item)}`;
        if (lastState.current.get(item) === signature) continue;
        lastState.current.set(item, signature);
        entries.forEach((entry) => writeSwallowableInstance(mesh, entry.index, item, entry.position, entry.rotation, entry.scale, dummy, matrix));
        changed = true;
      }
      if (changed) mesh.instanceMatrix.needsUpdate = true;
      changed = false;
    });
  });
  if (!enabled || !details.platforms.length) return null;
  return <>
    <instancedMesh ref={platformRef} args={[geometry, platformMaterial, details.platforms.length]} frustumCulled={false} />
    <instancedMesh ref={railRef} args={[geometry, railMaterial, details.rails.length]} frustumCulled={false} />
    <instancedMesh ref={postRef} args={[geometry, postMaterial, details.posts.length]} frustumCulled={false} />
    <instancedMesh ref={roofUnitRef} args={[geometry, roofUnitMaterial, details.roofUnits.length]} frustumCulled={false} />
    <instancedMesh ref={roofVentRef} args={[geometry, roofVentMaterial, details.roofVents.length]} frustumCulled={false} />
  </>;
});

// Lush, clustered cartoon crowns replace the single low-poly blob used for each tree.
// All crowns are instanced together so the extra silhouette detail stays inexpensive.
const InstancedTreeCrowns = React.memo(function InstancedTreeCrowns({ items, quality = 'High' }) {
  const meshRef = useRef(null);
  const trees = useMemo(() => items.filter((item) => item.kind === 'tree'), [items]);
  const clusters = useMemo(() => [
    { x: 0, y: 1.50, z: 0, scale: [0.68, 0.57, 0.64], shade: 1.02 },
    { x: -0.34, y: 1.33, z: 0.03, scale: [0.48, 0.46, 0.48], shade: 0.88 },
    { x: 0.34, y: 1.35, z: 0.02, scale: [0.48, 0.47, 0.48], shade: 1.12 },
    { x: 0, y: 1.30, z: -0.29, scale: [0.52, 0.46, 0.5], shade: 0.95 },
  ], []);
  const geometry = useMemo(() => new THREE.IcosahedronGeometry(1, quality === 'High' ? 2 : 1), [quality]);
  const material = useMemo(() => new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.9, metalness: 0.01 }), []);
  const entries = useMemo(() => trees.flatMap((item, treeIndex) => clusters.map((cluster, clusterIndex) => ({
    item, position: [cluster.x, cluster.y, cluster.z],
    rotation: (treeIndex + clusterIndex) % 5 * 0.19, scale: cluster.scale, shade: cluster.shade,
  }))), [trees, clusters]);
  const grouped = useMemo(() => groupInstancesByItem(entries), [entries]);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const lastState = useRef(new Map());
  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    mesh.count = entries.length;
    const color = new THREE.Color();
    const vividLeafGreen = new THREE.Color('#58d56b');
    entries.forEach((entry, index) => {
      // Lift every canopy towards a fresh green so shaded foliage never reads as black.
      color.set(entry.item.color || '#58ad70').lerp(vividLeafGreen, 0.42).multiplyScalar(Math.max(0.98, entry.shade));
      mesh.setColorAt(index, color);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [entries]);
  useFrame(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    let changed = false;
    for (const [item, itemEntries] of grouped) {
      if (!item.group) continue;
      const signature = swallowableTransformKey(item);
      if (lastState.current.get(item) === signature) continue;
      lastState.current.set(item, signature);
      itemEntries.forEach((entry) => writeSwallowableInstance(mesh, entry.index, item, entry.position, entry.rotation, entry.scale, dummy, matrix));
      changed = true;
    }
    if (changed) mesh.instanceMatrix.needsUpdate = true;
  });
  if (!entries.length) return null;
  return <instancedMesh ref={meshRef} args={[geometry, material, entries.length]} frustumCulled={false} castShadow={false} receiveShadow={false} />;
});

const CityAtmosphere = React.memo(function CityAtmosphere({ quality = 'High' }) {
  const cloudRef = useRef(null), hazeRef = useRef(null);
  const cloudGeometry = useMemo(() => new THREE.SphereGeometry(1, 12, 8), []);
  const cloudMaterial = useMemo(() => new THREE.MeshBasicMaterial({
    color: '#f4fbff', transparent: true, opacity: quality === 'Low' ? 0.15 : 0.24,
    depthWrite: false, fog: true,
  }), [quality]);
  const hazeGeometry = useMemo(() => new THREE.SphereGeometry(1, 12, 7), []);
  const hazeMaterial = useMemo(() => new THREE.MeshBasicMaterial({
    color: '#e2f2ef', transparent: true, opacity: quality === 'Low' ? 0.025 : 0.045,
    depthWrite: false, fog: true,
  }), [quality]);
  const clouds = useMemo(() => [
    { x: -82, y: 16.5, z: -47, phase: 0.2, puffs: [[0,0,0,4.2,1.15,2.1],[-2.7,-0.25,0.1,2.7,0.9,1.8],[2.8,-0.18,-0.15,3.1,0.95,1.9],[0.8,0.35,-0.45,2.6,1.1,1.8]] },
    { x: 78, y: 17.5, z: -62, phase: 1.7, puffs: [[0,0,0,4.4,1.1,2.0],[-2.9,-0.2,0.1,2.7,0.85,1.7],[2.7,-0.12,0.2,3.0,0.9,1.8],[0.2,0.34,-0.35,2.8,1.0,1.8]] },
    { x: -70, y: 15.2, z: 77, phase: 3.1, puffs: [[0,0,0,4.0,1.1,2.0],[-2.8,-0.15,0.1,2.6,0.85,1.8],[2.7,-0.12,-0.1,2.9,0.9,1.8],[0,0.3,-0.4,2.6,0.95,1.7]] },
    { x: 73, y: 16.2, z: 82, phase: 4.4, puffs: [[0,0,0,4.0,1.05,2.0],[-2.6,-0.15,0.1,2.5,0.82,1.7],[2.8,-0.12,-0.1,2.9,0.9,1.8]] },
    { x: 8, y: 18.5, z: -88, phase: 5.2, puffs: [[0,0,0,4.1,1.1,2.0],[-2.7,-0.2,0.1,2.7,0.85,1.8],[2.8,-0.15,-0.2,2.8,0.9,1.8]] },
  ], []);
  const cloudInstances = useMemo(() => clouds.flatMap((cloud, cloudIndex) => cloud.puffs.map((puff) => ({ cloudIndex, puff }))), [clouds]);
  const haze = useMemo(() => [
    { position: [0, 0.28, -73], scale: [27, 1.15, 3.2] },
    { position: [0, 0.25, 73], scale: [25, 1.05, 3.0] },
    { position: [-73, 0.24, 0], scale: [3.1, 1.0, 24] },
    { position: [73, 0.26, 0], scale: [3.0, 1.0, 24] },
  ], []);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  useEffect(() => {
    if (cloudRef.current) cloudRef.current.count = cloudInstances.length;
    if (hazeRef.current) {
      hazeRef.current.count = haze.length;
      haze.forEach((entry, index) => {
        dummy.position.set(...entry.position);
        dummy.scale.set(...entry.scale);
        dummy.updateMatrix();
        hazeRef.current.setMatrixAt(index, dummy.matrix);
      });
      hazeRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [cloudInstances, haze]);
  useFrame(({ clock }) => {
    const mesh = cloudRef.current;
    if (!mesh) return;
    const time = clock.elapsedTime;
    cloudInstances.forEach((entry, index) => {
      const cloud = clouds[entry.cloudIndex];
      const driftX = Math.sin(time * 0.055 + cloud.phase) * 1.25;
      const driftZ = Math.cos(time * 0.043 + cloud.phase) * 0.8;
      const [ox, oy, oz, sx, sy, sz] = entry.puff;
      dummy.position.set(cloud.x + driftX + ox, cloud.y + oy, cloud.z + driftZ + oz);
      dummy.scale.set(sx, sy, sz);
      dummy.rotation.set(0, Math.sin(time * 0.025 + cloud.phase) * 0.025, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return <>
    <instancedMesh ref={cloudRef} args={[cloudGeometry, cloudMaterial, cloudInstances.length]} frustumCulled={false} />
    <instancedMesh ref={hazeRef} args={[hazeGeometry, hazeMaterial, haze.length]} frustumCulled={false} />
  </>;
});

const InstancedRoadMarkings = React.memo(function InstancedRoadMarkings({ marks }) {
  const meshRef = useRef(null);
  const geometry = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const material = useMemo(() => new THREE.MeshBasicMaterial({ color: '#ffffff', vertexColors: true, toneMapped: false }), []);
  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const transform = new THREE.Object3D();
    marks.forEach((mark, index) => {
      transform.position.set(mark.position[0], mark.position[1], mark.position[2]);
      transform.scale.set(mark.size[0], mark.size[1], mark.size[2]);
      transform.rotation.set(0, 0, 0);
      transform.updateMatrix();
      mesh.setMatrixAt(index, transform.matrix);
      mesh.setColorAt(index, new THREE.Color(mark.color || '#f1d48a'));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [marks]);
  return <instancedMesh ref={meshRef} args={[geometry, material, marks.length]} frustumCulled={false} />;
});

const InstancedMountainRange = React.memo(function InstancedMountainRange({ mountains }) {
  const rockRef = useRef(null);
  const snowRef = useRef(null);
  const geometry = useMemo(() => new THREE.ConeGeometry(1, 1, 7, 1), []);
  const rockMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.98, flatShading: true }), []);
  const snowMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: '#dce8e6', roughness: 1, flatShading: true }), []);
  useEffect(() => {
    const rocks = rockRef.current;
    const snow = snowRef.current;
    if (!rocks || !snow) return;
    const transform = new THREE.Object3D();
    mountains.forEach((mountain, index) => {
      transform.position.set(mountain.x, -0.28 + mountain.height / 2, mountain.z);
      transform.scale.set(mountain.radius, mountain.height, mountain.radius);
      transform.rotation.set(0, 0, 0);
      transform.updateMatrix();
      rocks.setMatrixAt(index, transform.matrix);
      rocks.setColorAt(index, new THREE.Color(mountain.color));

      transform.position.set(mountain.x, -0.28 + mountain.height * 0.77, mountain.z);
      transform.scale.set(mountain.radius * 0.36, mountain.height * 0.32, mountain.radius * 0.36);
      transform.updateMatrix();
      snow.setMatrixAt(index, transform.matrix);
    });
    rocks.instanceMatrix.needsUpdate = true;
    snow.instanceMatrix.needsUpdate = true;
    if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
  }, [mountains]);
  return <>
    <instancedMesh ref={rockRef} args={[geometry, rockMaterial, mountains.length]} frustumCulled={false} />
    <instancedMesh ref={snowRef} args={[geometry, snowMaterial, mountains.length]} frustumCulled={false} />
  </>;
});

const InstancedGrass = React.memo(function InstancedGrass({ items, quality = 'High' }) {
  const meshRef = useRef(null);
  const materialRef = useRef(null);
  const countByQuality = quality === 'High' ? 2100 : quality === 'Medium' ? 1250 : 650;
  const blades = useMemo(() => {
    const random = seededRandom(41831);
    const obstacles = items.filter((item) => COLLISION_KINDS.has(item.kind));
    // Bucket props by a 4.5-unit spatial grid so grass placement never scans the entire city per blade.
    const bucketSize = 4.5;
    const buckets = new Map();
    const bucketCoord = (value) => Math.floor((value + 70) / bucketSize);
    for (const item of obstacles) {
      const key = `${bucketCoord(item.x)},${bucketCoord(item.z)}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(item);
    }
    const output = [];
    const maxAttempts = countByQuality * 15;
    for (let attempt = 0; attempt < maxAttempts && output.length < countByQuality; attempt += 1) {
      const x = between(random, -67.5, 67.5);
      const z = between(random, -67.5, 67.5);
      if (!isGreenArea(x, z, 2.8)) continue;
      let blocked = false;
      const gx = bucketCoord(x);
      const gz = bucketCoord(z);
      for (let bx = gx - 1; bx <= gx + 1 && !blocked; bx += 1) {
        for (let bz = gz - 1; bz <= gz + 1 && !blocked; bz += 1) {
          const nearby = buckets.get(`${bx},${bz}`) || [];
          for (const item of nearby) {
            if (Math.abs(item.x - x) > 2.8 || Math.abs(item.z - z) > 2.8) continue;
            const keepOut = Math.max(0.72, Number(item.footprint || 0.4) + (['house', 'bungalow', 'building', 'tower', 'kiosk'].includes(item.kind) ? 0.82 : 0.48));
            if (Math.hypot(item.x - x, item.z - z) < keepOut) { blocked = true; break; }
          }
        }
      }
      if (blocked) continue;
      output.push({
        x, z,
        height: between(random, 0.18, 0.42),
        width: between(random, 0.62, 1.05),
        color: pick(random, ['#4f9e4c', '#61ae54', '#7bc968', '#438f46', '#8bcf6d']),
      });
    }
    return output;
  }, [items, countByQuality]);
  const geometry = useMemo(() => new THREE.ConeGeometry(0.075, 0.5, 3, 1), []);
  const material = useMemo(() => {
    // Instance colours are supplied by InstancedMesh.setColorAt; no per-vertex color attribute is required.
    const next = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, metalness: 0, side: THREE.DoubleSide });
    next.onBeforeCompile = (shader) => {
      shader.uniforms.uGrassTime = { value: 0 };
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uGrassTime;');
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        float grassTip = max(0.0, position.y + 0.5);
        float grassPhase = uGrassTime * 1.15 + instanceMatrix[3][0] * 0.19 + instanceMatrix[3][2] * 0.23;
        transformed.x += sin(grassPhase) * 0.085 * grassTip;
        transformed.z += cos(grassPhase * 0.79) * 0.045 * grassTip;
      `);
      next.userData.grassShader = shader;
    };
    next.customProgramCacheKey = () => 'cartoon-town-grass-wind-v1';
    materialRef.current = next;
    return next;
  }, []);
  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const transform = new THREE.Object3D();
    blades.forEach((blade, index) => {
      transform.position.set(blade.x, blade.height * 0.5, blade.z);
      transform.scale.set(blade.width, blade.height, blade.width);
      transform.rotation.set(0, (index % 7) * 0.9, 0);
      transform.updateMatrix();
      mesh.setMatrixAt(index, transform.matrix);
      mesh.setColorAt(index, new THREE.Color(blade.color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [blades]);
  useFrame(({ clock }) => {
    const shader = materialRef.current?.userData?.grassShader;
    if (shader?.uniforms?.uGrassTime) shader.uniforms.uGrassTime.value = clock.elapsedTime;
  });
  if (!blades.length) return null;
  return <instancedMesh ref={meshRef} args={[geometry, material, blades.length]} frustumCulled={false} castShadow={false} receiveShadow={false} />;
});

const CityFloor = React.memo(function CityFloor({ highQuality = false, items = [], graphicsQuality = 'High' }) {
  const roadMaterial = useMemo(() => {
    const map = getSurfaceTexture('asphalt');
    if (map) { map.repeat.set(34, 2); map.needsUpdate = true; }
    return new THREE.MeshStandardMaterial({ color: '#414c58', map: map || null, roughness: 0.93, metalness: 0.02 });
  }, []);
  const grassGroundMaterial = useMemo(() => {
    const map = getSurfaceTexture('grass');
    if (map) { map.repeat.set(68, 68); map.needsUpdate = true; }
    return new THREE.MeshStandardMaterial({ color: '#75b873', map: map || null, roughness: 0.98 });
  }, []);
  const roadMarks = useMemo(() => {
    const marks = [];
    ROAD_COORDS.forEach((road, index) => {
      for (let segment = -8; segment <= 8; segment += 1) {
        const along = segment * 7.55;
        marks.push({ id: `h-${index}-${segment}`, position: [along, 0.035, road], size: [1.7, 0.012, 0.055], color: '#e8c979' });
        marks.push({ id: `v-${index}-${segment}`, position: [road, 0.035, along], size: [0.055, 0.012, 1.7], color: '#e8c979' });
      }
    });

    // Clearly marked pedestrian crossings at the busier intersections. These
    // are one instanced batch, not hundreds of individual React meshes.
    const mainRoads = ROAD_COORDS.filter((_, index) => index % 2 === 0);
    mainRoads.forEach((crossX) => {
      mainRoads.forEach((crossZ) => {
        [-1, 1].forEach((side) => {
          for (let stripe = -2; stripe <= 2; stripe += 1) {
            const offset = stripe * 0.43;
            marks.push({
              id: `cross-v-${crossX}-${crossZ}-${side}-${stripe}`,
              position: [crossX + offset, 0.047, crossZ + side * 2.58],
              size: [0.23, 0.018, 3.15],
              color: '#f4f6f2',
            });
            marks.push({
              id: `cross-h-${crossX}-${crossZ}-${side}-${stripe}`,
              position: [crossX + side * 2.58, 0.047, crossZ + offset],
              size: [3.15, 0.018, 0.23],
              color: '#f4f6f2',
            });
          }
        });
      });
    });
    return marks;
  }, []);
  const mountains = useMemo(() => {
    const output = [];
    const shades = ['#607b83', '#6f8790', '#536e78', '#82979b', '#4d6871'];
    for (let index = -7; index <= 7; index += 1) {
      const along = index * 9 + (index % 2) * 1.1;
      const heightA = 7.0 + ((index * index + 3) % 5) * 1.35;
      const radiusA = 5.2 + ((index + 7) % 4) * 0.9;
      output.push({ id: `north-${index}`, x: along, z: -79, radius: radiusA, height: heightA, color: shades[(index + 12) % shades.length] });
      output.push({ id: `south-${index}`, x: along, z: 79, radius: radiusA * 1.05, height: heightA * 0.92, color: shades[(index + 14) % shades.length] });
      output.push({ id: `west-${index}`, x: -79, z: along, radius: radiusA * 0.96, height: heightA * 1.08, color: shades[(index + 10) % shades.length] });
      output.push({ id: `east-${index}`, x: 79, z: along, radius: radiusA * 1.08, height: heightA * 0.95, color: shades[(index + 13) % shades.length] });
    }
    return output;
  }, []);
  return (
    <group>
      {/* Open ocean surrounds the square city. It is scenery beyond the playable boundary. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.62, 0]} receiveShadow={false}>
        <planeGeometry args={[420, 420]} />
        <meshStandardMaterial color="#176f91" roughness={0.34} metalness={0.12} />
      </mesh>
      {/* The playable city is a square, not a circular island. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow={highQuality}>
        <planeGeometry args={[140, 140]} />
        <primitive object={grassGroundMaterial} attach="material" />
      </mesh>
      {/* Four distinct coast strips mark the hard square map boundary. */}
      {[
        { id: 'shore-n', position: [0, -0.015, -70], size: [140, 0.08, 0.6] },
        { id: 'shore-s', position: [0, -0.015, 70], size: [140, 0.08, 0.6] },
        { id: 'shore-w', position: [-70, -0.015, 0], size: [0.6, 0.08, 140] },
        { id: 'shore-e', position: [70, -0.015, 0], size: [0.6, 0.08, 140] },
      ].map((edge) => (
        <mesh key={edge.id} position={edge.position}>
          <boxGeometry args={edge.size} />
          <meshStandardMaterial color="#d4c48b" roughness={0.9} />
        </mesh>
      ))}
      {/* Instanced mountain geometry reduces dozens of static draw calls. */}
      <InstancedMountainRange mountains={mountains} />
      <InstancedGrass items={items} quality={graphicsQuality} />
      {/* Roads stop inside the square edge; only traffic objects travel on the asphalt. */}
      {ROAD_COORDS.map((road) => (
        <React.Fragment key={`roads-${road}`}>
          <mesh position={[0, 0, road]} receiveShadow={false}>
            <boxGeometry args={[138, 0.05, 3.8]} />
            <primitive object={roadMaterial} attach="material" />
          </mesh>
          <mesh position={[road, 0, 0]} receiveShadow={false}>
            <boxGeometry args={[3.8, 0.05, 138]} />
            <primitive object={roadMaterial} attach="material" />
          </mesh>
          {[-1, 1].map((side) => (
            <React.Fragment key={`sidewalk-${road}-${side}`}>
              <mesh position={[0, 0.012, road + side * 2.08]} receiveShadow={false}>
                <boxGeometry args={[138, 0.055, 0.38]} />
                <meshStandardMaterial color="#b8bdbe" roughness={0.94} />
              </mesh>
              <mesh position={[road + side * 2.08, 0.012, 0]} receiveShadow={false}>
                <boxGeometry args={[0.38, 0.055, 138]} />
                <meshStandardMaterial color="#b8bdbe" roughness={0.94} />
              </mesh>
            </React.Fragment>
          ))}
        </React.Fragment>
      ))}
      <InstancedRoadMarkings marks={roadMarks} />
      {[-40, 0, 40].flatMap((x) => [-40, 0, 40].map((z) => (
        <mesh key={`park-${x}-${z}`} position={[x, 0.022, z]}>
          <boxGeometry args={[3.7, 0.018, 3.7]} />
          <meshStandardMaterial color="#79c781" roughness={1} />
        </mesh>
      )))}
    </group>
  );
});

function Wormhole({ color, radius, groupRef, ringRef, rimStyle = 'plain' }) {
  const energyArcARef = useRef(null);
  const energyArcBRef = useRef(null);
  const points = useMemo(() => Array.from({ length: 16 }, (_, index) => {
    const angle = (index / 16) * Math.PI * 2;
    return { angle, x: Math.cos(angle), z: Math.sin(angle) };
  }), []);
  const petals = useMemo(() => Array.from({ length: 12 }, (_, index) => {
    const angle = (index / 12) * Math.PI * 2;
    return { angle, x: Math.cos(angle) * 1.08, z: Math.sin(angle) * 1.08 };
  }), []);
  const wellMaterial = useMemo(() => new THREE.ShaderMaterial({
    uniforms: {
      ringColor: { value: new THREE.Color(color) },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform vec3 ringColor;
      uniform float uTime;
      void main() {
        vec2 p = (vUv - vec2(0.5)) * 2.0;
        float d = clamp(length(p), 0.0, 1.0);
        float angle = atan(p.y, p.x);

        // A subtle, slowly shifting warp makes the void feel deep and alive,
        // while the centre remains genuinely black instead of a coloured disc.
        float warp = sin(angle * 4.0 + uTime * 0.18) * 0.012
                   + sin(angle * 7.0 - uTime * 0.11) * 0.006;
        float depthRadius = clamp(d + warp * smoothstep(0.08, 0.96, d), 0.0, 1.0);

        // Radial lighting reads as a steep inner funnel: absolute black at
        // the horizon, deep charcoal on the inner wall, slightly lighter at
        // the lip. The contrast is intentionally stronger than the old shader.
        float wallLight = pow(smoothstep(0.08, 0.96, depthRadius), 1.55);
        vec3 abyss = vec3(0.0, 0.0, 0.0005);
        vec3 wall = vec3(0.052, 0.064, 0.080);
        vec3 colour = mix(abyss, wall, wallLight);

        // Extremely subtle concentric shadow bands suggest depth without
        // adding coloured rings inside the hole.
        float bandOuter = exp(-((depthRadius - 0.78) * (depthRadius - 0.78)) * 720.0);
        float bandMiddle = exp(-((depthRadius - 0.57) * (depthRadius - 0.57)) * 900.0);
        float bandInner = exp(-((depthRadius - 0.36) * (depthRadius - 0.36)) * 1150.0);
        colour *= 1.0 - bandOuter * 0.30 - bandMiddle * 0.19 - bandInner * 0.12;

        // Keep the very centre almost lightless to sell the endless-pit look.
        float horizonFalloff = smoothstep(0.015, 0.30, depthRadius);
        colour *= horizonFalloff;

        // Three slow energy streams spiral down the inner funnel. They stay
        // on the wall so the centre remains a genuine dark void.
        float spiralPhase = angle * 3.0 + depthRadius * 22.0 - uTime * 1.15;
        float spiralLines = pow(max(0.0, sin(spiralPhase) * 0.5 + 0.5), 8.0);
        float spiralMask = smoothstep(0.32, 0.55, depthRadius)
                         * (1.0 - smoothstep(0.84, 0.985, depthRadius));
        float innerCurrent = pow(max(0.0, sin(angle * 2.0 - uTime * 0.72 + depthRadius * 12.0) * 0.5 + 0.5), 5.0);
        colour += ringColor * spiralLines * spiralMask * 0.16;
        colour += ringColor * innerCurrent * spiralMask * 0.035;

        // A tiny reflected tint lives only near the far inner wall, never in
        // the centre; the bright custom colour stays on the external rim.
        float reflectedEdge = smoothstep(0.76, 0.985, depthRadius)
                            * (1.0 - smoothstep(0.985, 1.0, depthRadius));
        colour += ringColor * reflectedEdge * 0.018;
        gl_FragColor = vec4(colour, 1.0);
      }
    `,
    side: THREE.DoubleSide,
    depthWrite: true,
    toneMapped: false,
  }), [color]);
  useFrame(({ clock }) => {
    const time = clock.elapsedTime;
    if (wellMaterial.uniforms.uTime) wellMaterial.uniforms.uTime.value = time;
    if (ringRef?.current?.material) ringRef.current.material.emissiveIntensity = 0.42 + Math.sin(time * 2.2) * 0.10;
    if (energyArcARef.current) {
      energyArcARef.current.rotation.y = time * 0.72;
      energyArcARef.current.rotation.z = Math.sin(time * 0.55) * 0.035;
      energyArcARef.current.material.opacity = 0.38 + (Math.sin(time * 1.8) + 1) * 0.08;
    }
    if (energyArcBRef.current) {
      energyArcBRef.current.rotation.y = -time * 0.48 + 1.4;
      energyArcBRef.current.rotation.z = Math.cos(time * 0.62) * 0.025;
    }
  });
  useEffect(() => () => wellMaterial.dispose(), [wellMaterial]);

  return (
    <group ref={groupRef} position={[0, 0.01, 0]} scale={[radius, radius, radius]}>
      {/* Dark tapered inner wall plus a black radial well surface keep the opening visible on both asphalt and grass. */}
      <mesh position={[0, -0.445, 0]} renderOrder={4}>
        <cylinderGeometry args={[0.925, 0.012, 1.06, 48, 12, true]} />
        <meshBasicMaterial color="#010207" side={THREE.DoubleSide} toneMapped={false} />
      </mesh>
      {/* This radial black well sits just above ground level so roads/grass never visually fill the hole. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.032, 0]} renderOrder={8}>
        <circleGeometry args={[0.815, 40]} />
        <primitive object={wellMaterial} attach="material" />
      </mesh>
      {/* One faint graphite contour gives the dark funnel a 3D lip cue without
          putting cyan/purple rings inside what should read as an endless void. */}
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.040, 0]} renderOrder={9}>
        <torusGeometry args={[0.69, 0.012, 5, 40]} />
        <meshBasicMaterial color="#080b10" transparent opacity={0.38} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={ringRef} rotation={[Math.PI / 2, 0, 0]} position={[0, 0.075, 0]} renderOrder={10}>
        <torusGeometry args={[0.86, 0.06, 8, 40]} />
        <meshPhysicalMaterial color={color} emissive={color} emissiveIntensity={0.46} roughness={0.26} metalness={0.14} clearcoat={0.52} />
      </mesh>
      <mesh ref={energyArcARef} rotation={[Math.PI / 2, 0, 0]} position={[0, 0.055, 0]} renderOrder={9}>
        <torusGeometry args={[1.015, 0.018, 5, 56, Math.PI * 1.24]} />
        <meshBasicMaterial color={color} transparent opacity={0.46} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={energyArcBRef} rotation={[Math.PI / 2, 0.02, 0.8]} position={[0, 0.052, 0]} renderOrder={9}>
        <torusGeometry args={[1.105, 0.009, 4, 48, Math.PI * 0.92]} />
        <meshBasicMaterial color={color} transparent opacity={0.34} depthWrite={false} toneMapped={false} />
      </mesh>
      {rimStyle === 'flower' && petals.map(({ angle, x, z }) => (
        <mesh key={`flower-${angle}`} position={[x, 0.07, z]} rotation={[0, -angle - Math.PI / 2, 0]} scale={[0.085, 0.035, 0.13]} renderOrder={11}>
          <sphereGeometry args={[1, 8, 6]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.18} roughness={0.4} />
        </mesh>
      ))}
      {rimStyle === 'star' && points.filter((_, i) => i % 2 === 0).map(({ angle, x, z }) => (
        <mesh key={`star-${angle}`} position={[x * 1.08, 0.075, z * 1.08]} rotation={[0, -angle, Math.PI / 4]} scale={[0.11, 0.055, 0.11]} renderOrder={11}>
          <octahedronGeometry args={[1, 0]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.24} metalness={0.16} roughness={0.3} />
        </mesh>
      ))}
      {rimStyle === 'gear' && points.map(({ angle, x, z }) => (
        <mesh key={`gear-${angle}`} position={[x * 1.06, 0.07, z * 1.06]} rotation={[0, -angle, 0]} scale={[0.13, 0.045, 0.075]} renderOrder={11}>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.16} metalness={0.22} roughness={0.34} />
        </mesh>
      ))}
      {rimStyle === 'halo' && <>
        <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.07, 0]} renderOrder={11}>
          <torusGeometry args={[1.04, 0.025, 6, 40]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.35} metalness={0.25} roughness={0.25} />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.07, 0]} scale={[1.12, 1.12, 1.12]} renderOrder={11}>
          <torusGeometry args={[0.98, 0.012, 5, 40]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.25} />
        </mesh>
      </>}
    </group>
  );
}

function RendererQuality({ quality }) {
  const { gl } = useThree();
  useEffect(() => {
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = quality === 'High' ? 1.12 : quality === 'Medium' ? 1.04 : 1.0;
    gl.shadowMap.enabled = quality === 'High';
    gl.shadowMap.type = THREE.PCFSoftShadowMap;
  }, [gl, quality]);
  return null;
}

function AdaptiveRenderScale({ quality }) {
  const { setDpr } = useThree();
  const monitor = useRef({ elapsed: 0, averageMs: 16.7, current: 1, min: 0.68, max: 1.12 });

  useEffect(() => {
    const limits = quality === 'High'
      ? { start: 1.0, min: 0.68, max: 1.12 }
      : quality === 'Medium'
        ? { start: 0.9, min: 0.66, max: 0.9 }
        : { start: 0.68, min: 0.54, max: 0.68 };
    monitor.current = { elapsed: 0, averageMs: 16.7, current: limits.start, min: limits.min, max: limits.max };
    setDpr(limits.start);
  }, [quality, setDpr]);

  useFrame((_, delta) => {
    const state = monitor.current;
    // Ignore extreme tab-resume pauses; they are not a useful measure of render load.
    const frameMs = Math.max(8, Math.min(50, delta * 1000));
    state.averageMs += (frameMs - state.averageMs) * 0.06;
    state.elapsed += Math.min(delta, 0.05);
    if (state.elapsed < 1.5) return;
    state.elapsed = 0;

    let next = state.current;
    if (state.averageMs > 21.5) next = Math.max(state.min, state.current - 0.08);
    else if (state.averageMs < 15.5) next = Math.min(state.max, state.current + 0.04);

    if (Math.abs(next - state.current) >= 0.03) {
      state.current = Number(next.toFixed(2));
      setDpr(state.current);
    }
  });
  return null;
}

const Arena = React.memo(function Arena({ resetToken, worldSeed, spawnX, spawnZ, playing, onStats, onMessage, onNetworkState, onSwallow, remoteSwallowEventsRef, localSwallowAcksRef, livePlayers, livePlayersRef, localWalletAddress, touchInputRef, mouseInputRef, customization, speedBoostActive, showBots, graphicsQuality, zoomOptic }) {
  const citySeed = Number.isFinite(Number(worldSeed)) ? Number(worldSeed) : resetToken;
  const items = useMemo(() => buildCity(citySeed + 2026), [citySeed]);
  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const movingTraffic = useMemo(() => items.filter((item) => item.kind === 'car' && item.moving), [items]);
  const playerGroupRef = useRef(null);
  const playerRingRef = useRef(null);
  const botGroupRefs = useRef([]);
  const botRingRefs = useRef([]);
  const remoteGroupRefs = useRef({});
  const remoteRingRefs = useRef({});
  const localSwallowLedgerRef = useRef({});
  const networkSendElapsedRef = useRef(0);
  const cullingElapsedRef = useRef(0);
  const cullingInitializedRef = useRef(false);
  const bots = useMemo(() => PRACTICE_BOT_DEFS.map((bot, index) => ({ ...bot, active: true, radius: START_RADIUS, score: 0, swallowed: 0, targetX: bot.x, targetZ: bot.z, targetItemId: null, targetOpponentId: null, behavior: 'forage', velocityX: 0, velocityZ: 0, think: 0.2 + index * 0.17, isEating: false })), [resetToken]);
  const keysRef = useRef(new Set());
  const timeRef = useRef(0);
  const { camera, raycaster } = useThree();
  const mousePlane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.035), []);
  const mousePoint = useMemo(() => new THREE.Vector3(), []);
  const mouseNdc = useMemo(() => new THREE.Vector2(), []);
  const cameraTarget = useMemo(() => new THREE.Vector3(), []);
  const desiredPosition = useMemo(() => new THREE.Vector3(), []);
  const opticFactor = Math.max(1, Number(zoomOptic) || 2) / 2;
  const player = useRef({ x: Number(spawnX) || -1.4, z: Number(spawnZ) || 1.4, velocityX: 0, velocityZ: 0, radius: START_RADIUS, score: 0, swallowed: 0 });


  useEffect(() => {
    keysRef.current.clear();
    if (!playing) return undefined;
    const onKeyDown = (event) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      const key = event.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
        keysRef.current.add(key);
        event.preventDefault();
      }
    };
    const onKeyUp = (event) => keysRef.current.delete(event.key.toLowerCase());
    const onBlur = () => keysRef.current.clear();
    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      keysRef.current.clear();
    };
  }, [playing]);

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.035);
    timeRef.current += delta;
    const data = player.current;
    const localAcks = localSwallowAcksRef?.current || [];
    while (localAcks.length) {
      const ack = localAcks.shift();
      const item = itemById.get(ack.itemId);
      const ledger = localSwallowLedgerRef.current[ack.itemId];
      if (!item || !ledger) continue;
      if (ack.accepted === true) {
        ledger.state = 'accepted';
        if (ledger.completed) delete localSwallowLedgerRef.current[ack.itemId];
      } else if (ack.accepted === false) {
        ledger.state = 'rejected';
        if (ledger.completed) {
          data.radius = Math.max(START_RADIUS, data.radius - Number(ledger.radiusDelta || 0));
          data.score = Math.max(0, data.score - Number(ledger.scoreDelta || 0));
          data.swallowed = Math.max(0, data.swallowed - 1);
          onStats({ radius: data.radius, score: data.score, swallowed: data.swallowed, bots: [] });
          delete localSwallowLedgerRef.current[ack.itemId];
        }
        item.active = true; item.sinking = false; item.sinkingBy = null; item.sinkElapsed = 0;
        if (item.group) {
          item.group.visible = true; item.group.position.x = item.x; item.group.position.z = item.z;
          item.group.position.y = 0; item.group.rotation.set(0, 0, 0); item.group.scale.setScalar(1);
        }
      }
    }
    const remoteEvents = remoteSwallowEventsRef?.current || [];
    while (remoteEvents.length) {
      const event = remoteEvents.shift();
      const target = itemById.get(event.itemId);
      if (!target) continue;
      if (event.rejected) {
        target.active = true; target.sinking = false; target.sinkingBy = null; target.sinkElapsed = 0;
        if (target.group) {
          target.group.visible = true; target.group.position.x = target.x; target.group.position.z = target.z;
          target.group.position.y = 0; target.group.rotation.set(0, 0, 0); target.group.scale.setScalar(1);
        }
        continue;
      }
      if (!target.active) continue;
      if (event.silent) {
        target.active = false; target.sinking = false;
        if (target.group) target.group.visible = false;
      } else {
        target.sinking = true; target.sinkingBy = `remote:${String(event.wallet || '').toLowerCase()}`;
        target.sinkElapsed = 0; target.sinkStartX = target.x; target.sinkStartZ = target.z;
      }
    }
    const remoteStateMap = livePlayersRef?.current || {};
    for (const [wallet, remote] of Object.entries(remoteStateMap)) {
      const group = remoteGroupRefs.current[wallet];
      if (!group || !remote || !Number.isFinite(Number(remote.x)) || !Number.isFinite(Number(remote.z))) continue;
      const sampleAge = THREE.MathUtils.clamp((performance.now() - Number(remote._receivedAt || performance.now())) / 1000, 0, 0.12);
      const targetX = THREE.MathUtils.clamp(Number(remote.x) + Number(remote._velocityX || 0) * sampleAge, -WORLD_EDGE, WORLD_EDGE);
      const targetZ = THREE.MathUtils.clamp(Number(remote.z) + Number(remote._velocityZ || 0) * sampleAge, -WORLD_EDGE, WORLD_EDGE);
      const targetRadius = Math.max(START_RADIUS, Number(remote.radius) || START_RADIUS);
      const error = Math.hypot(targetX - group.position.x, targetZ - group.position.z);
      if (!group.userData.remoteInitialized || error > 12) {
        group.position.x = targetX;
        group.position.z = targetZ;
        group.scale.setScalar(targetRadius);
        group.userData.remoteInitialized = true;
      } else {
        const positionAlpha = 1 - Math.exp(-18 * delta);
        group.position.x = THREE.MathUtils.lerp(group.position.x, targetX, positionAlpha);
        group.position.z = THREE.MathUtils.lerp(group.position.z, targetZ, positionAlpha);
        const scaleAlpha = 1 - Math.exp(-12 * delta);
        group.scale.setScalar(THREE.MathUtils.lerp(group.scale.x, targetRadius, scaleAlpha));
      }
      const ring = remoteRingRefs.current[wallet];
      if (ring && playing) ring.rotation.z = Math.sin(timeRef.current * 1.1) * 0.015;
    }
    const keys = keysRef.current;
    let dx = 0;
    let dz = 0;
    const keyboardActive = keys.size > 0;
    const usingMouse = !keyboardActive && !touchInputRef.current?.active && Boolean(mouseInputRef.current?.active);
    if (keys.has('a') || keys.has('arrowleft')) dx -= 1;
    if (keys.has('d') || keys.has('arrowright')) dx += 1;
    if (keys.has('w') || keys.has('arrowup')) dz -= 1;
    if (keys.has('s') || keys.has('arrowdown')) dz += 1;

    const touch = touchInputRef.current;
    if (!keyboardActive && touch?.active) {
      dx = Number(touch.x || 0);
      dz = Number(touch.z || 0);
    } else if (usingMouse) {
      const ndc = mouseInputRef.current;
      mouseNdc.set(ndc.x, ndc.y);
      raycaster.setFromCamera(mouseNdc, camera);
      const point = raycaster.ray.intersectPlane(mousePlane, mousePoint);
      if (point) {
        const vx = point.x / WORLD_SCALE - data.x;
        const vz = point.z / WORLD_SCALE - data.z;
        const distance = Math.hypot(vx, vz);
        if (distance > 0.07) {
          dx = vx / distance;
          dz = vz / distance;
          // Cursor distance chooses direction only. The player moves at the same top speed
          // as keyboard/joystick input; do not damp the mouse vector near the target.
        }
      }
    }

    const inputLength = Math.hypot(dx, dz);
    if (inputLength > 1) { dx /= inputLength; dz /= inputLength; }
    const baseSpeed = Math.max(5.6, 10.2 - data.radius * 0.25);
    // Keep the established top speed and boost multiplier, but ease velocity toward
    // the current input so mouse, keyboard and touch all feel smooth and responsive.
    const speed = baseSpeed * 0.45 * (speedBoostActive ? 2 : 1);
    const targetVelocityX = playing ? dx * speed : 0;
    const targetVelocityZ = playing ? dz * speed : 0;
    const velocityBlend = 1 - Math.exp(-16 * delta);
    data.velocityX = THREE.MathUtils.lerp(Number(data.velocityX) || 0, targetVelocityX, velocityBlend);
    data.velocityZ = THREE.MathUtils.lerp(Number(data.velocityZ) || 0, targetVelocityZ, velocityBlend);
    if (playing) {
      data.x = THREE.MathUtils.clamp(data.x + data.velocityX * delta, -WORLD_EDGE, WORLD_EDGE);
      data.z = THREE.MathUtils.clamp(data.z + data.velocityZ * delta, -WORLD_EDGE, WORLD_EDGE);
    }

    // Lightweight moving traffic: cars follow fixed lanes, wrap around the map, and pause
    // when an edible player/bot gets close so the catch feels intentional instead of frustrating.
    if (playing) {
      for (const item of movingTraffic) {
        if (!item.active || item.sinking) continue;
        let stoppingDistance = Math.max(2.8, data.radius * 2.05 + 1.05);
        let stopForHole = data.radius >= item.requiredSize && Math.hypot(item.x - data.x, item.z - data.z) <= stoppingDistance;
        if (!stopForHole && showBots) {
          for (const bot of bots) {
            if (!bot.active || bot.isEating || bot.radius < item.requiredSize) continue;
            const botStopDistance = Math.max(2.8, bot.radius * 2.05 + 1.05);
            if (Math.hypot(item.x - bot.x, item.z - bot.z) <= botStopDistance) { stopForHole = true; break; }
          }
        }
        item.trafficStopped = stopForHole;
        if (!stopForHole) {
          const axis = item.travelAxis === 'z' ? 'z' : 'x';
          item[axis] += item.travelDirection * item.trafficSpeed * delta;
          if (item[axis] > 68) item[axis] = -68;
          else if (item[axis] < -68) item[axis] = 68;
          if (item.group) { item.group.position.x = item.x; item.group.position.z = item.z; }
        }
      }
    }

    // Practice-only rivals use strategic target selection, threat awareness and smoothed movement.
    // This is client-side practice AI only; online player state and contract rules are unaffected.
    if (playing && showBots) {
      const activeBots = bots.filter((entry) => entry.active && !entry.isEating);
      for (let index = 0; index < bots.length; index += 1) {
        const bot = bots[index];
        if (!bot.active) continue;
        bot.think -= delta;
        const currentTarget = bot.targetItemId ? itemById.get(bot.targetItemId) : null;
        if (currentTarget?.moving && currentTarget.active && !currentTarget.sinking) {
          bot.targetX = currentTarget.x;
          bot.targetZ = currentTarget.z;
        }

        const targetInvalid = bot.targetItemId && (!currentTarget || !currentTarget.active || currentTarget.sinking || bot.radius < currentTarget.requiredSize);
        if (!bot.isEating && (bot.think <= 0 || targetInvalid || (bot.behavior === 'hunt' && !bots.some((other) => other.active && other.id === bot.targetOpponentId)))) {
          const threats = [];
          if (data.radius >= bot.radius + 0.22) {
            const distance = Math.hypot(data.x - bot.x, data.z - bot.z);
            if (distance < 16) threats.push({ id: 'player', x: data.x, z: data.z, distance });
          }
          for (const rival of activeBots) {
            if (rival.id === bot.id || rival.radius < bot.radius + 0.22) continue;
            const distance = Math.hypot(rival.x - bot.x, rival.z - bot.z);
            if (distance < 16) threats.push({ id: rival.id, x: rival.x, z: rival.z, distance });
          }
          threats.sort((left, right) => left.distance - right.distance);
          const nearestThreat = threats[0];

          if (nearestThreat) {
            const awayX = bot.x - nearestThreat.x;
            const awayZ = bot.z - nearestThreat.z;
            const awayLength = Math.max(0.001, Math.hypot(awayX, awayZ));
            bot.behavior = 'evade';
            bot.targetItemId = null;
            bot.targetOpponentId = null;
            bot.targetX = THREE.MathUtils.clamp(bot.x + (awayX / awayLength) * 18, -WORLD_EDGE, WORLD_EDGE);
            bot.targetZ = THREE.MathUtils.clamp(bot.z + (awayZ / awayLength) * 18, -WORLD_EDGE, WORLD_EDGE);
            bot.think = 0.48 + index * 0.05;
          } else {
            const prey = activeBots
              .filter((other) => other.id !== bot.id && bot.radius >= other.radius + 0.38)
              .map((other) => ({ other, distance: Math.hypot(other.x - bot.x, other.z - bot.z) }))
              .filter((entry) => entry.distance < 22)
              .sort((left, right) => left.distance - right.distance)[0];

            if (prey) {
              bot.behavior = 'hunt';
              bot.targetItemId = null;
              bot.targetOpponentId = prey.other.id;
              bot.targetX = prey.other.x;
              bot.targetZ = prey.other.z;
              bot.think = 0.38 + index * 0.04;
            } else {
              let best = null;
              let bestUtility = -Infinity;
              for (const item of items) {
                if (!item.active || item.sinking || item.requiredSize > bot.radius) continue;
                const distance = Math.hypot(item.x - bot.x, item.z - bot.z);
                const competingBots = activeBots.filter((other) => other.id !== bot.id && other.targetItemId === item.id).length;
                const reward = Number(item.points || 0) + Number(item.gain || 0) * 140;
                const utility = reward / (5 + distance + competingBots * 12);
                if (utility > bestUtility) {
                  best = item;
                  bestUtility = utility;
                }
              }
              bot.behavior = 'forage';
              bot.targetOpponentId = null;
              bot.targetItemId = best?.id || null;
              if (best) {
                bot.targetX = best.x;
                bot.targetZ = best.z;
              } else {
                const phase = timeRef.current * 0.25 + index * 1.7;
                bot.targetX = Math.sin(phase) * 29;
                bot.targetZ = Math.cos(phase * 0.82) * 29;
              }
              bot.think = 0.72 + index * 0.08;
            }
          }
        }

        if (!bot.isEating) {
          if (bot.behavior === 'hunt' && bot.targetOpponentId) {
            const prey = bots.find((other) => other.active && other.id === bot.targetOpponentId);
            if (prey) {
              bot.targetX = prey.x;
              bot.targetZ = prey.z;
            } else {
              bot.targetOpponentId = null;
              bot.think = 0;
            }
          }

          const vx = bot.targetX - bot.x;
          const vz = bot.targetZ - bot.z;
          const distance = Math.hypot(vx, vz);
          const botSpeed = Math.max(3.0, 4.05 - bot.radius * 0.16);
          const wantsToMove = distance > (bot.behavior === 'evade' ? 0.45 : 0.12);
          const desiredVX = wantsToMove ? (vx / Math.max(distance, 0.001)) * botSpeed : 0;
          const desiredVZ = wantsToMove ? (vz / Math.max(distance, 0.001)) * botSpeed : 0;
          const movementBlend = 1 - Math.exp(-5.8 * delta);
          bot.velocityX = THREE.MathUtils.lerp(Number(bot.velocityX) || 0, desiredVX, movementBlend);
          bot.velocityZ = THREE.MathUtils.lerp(Number(bot.velocityZ) || 0, desiredVZ, movementBlend);
          bot.x = THREE.MathUtils.clamp(bot.x + bot.velocityX * delta, -WORLD_EDGE, WORLD_EDGE);
          bot.z = THREE.MathUtils.clamp(bot.z + bot.velocityZ * delta, -WORLD_EDGE, WORLD_EDGE);

          const target = bot.targetItemId ? itemById.get(bot.targetItemId) : null;
          if (target && target.active && !target.sinking && bot.radius >= target.requiredSize) {
            const targetDistance = Math.hypot(target.x - bot.x, target.z - bot.z);
            const captureExtra = target.kind === 'lamp' ? 1.0 : target.kind === 'car' ? 1.55 : target.kind === 'tree' ? 0.92 : target.kind === 'person' ? 0.86 : target.kind === 'palm' ? 0.98 : target.kind === 'rock' ? 0.78 : target.kind === 'tyre' ? 0.92 : target.kind === 'log' ? 0.88 : 0.32;
            const captureDistance = bot.radius * 0.98 + Math.max(captureExtra, target.footprint * 0.78);
            if (targetDistance <= captureDistance) {
              target.sinking = true;
              target.sinkingBy = bot.id;
              target.sinkElapsed = 0;
              target.sinkStartX = target.x;
              target.sinkStartZ = target.z;
              bot.isEating = true;
              bot.velocityX = 0;
              bot.velocityZ = 0;
            }
          }
        }
        const botGroup = botGroupRefs.current[index];
        if (botGroup) {
          botGroup.position.x = bot.x;
          botGroup.position.z = bot.z;
          botGroup.scale.setScalar(bot.radius);
        }
        const botRing = botRingRefs.current[index];
        if (botRing && playing) botRing.rotation.z = Math.sin(timeRef.current * 1.1 + index) * 0.015;
      }
    }

    // Wormholes can swallow smaller rivals when their openings overlap. This is practice-only AI combat.
    if (playing && showBots) {
      let botCollisionChanged = false;
      for (let first = 0; first < bots.length; first += 1) {
        const a = bots[first];
        if (!a.active || a.isEating) continue;
        for (let second = first + 1; second < bots.length; second += 1) {
          const b = bots[second];
          if (!b.active || b.isEating) continue;
          const distance = Math.hypot(a.x - b.x, a.z - b.z);
          if (distance > Math.max(a.radius, b.radius) * 0.72) continue;
          const larger = a.radius >= b.radius ? a : b;
          const smaller = larger === a ? b : a;
          if (larger.radius < smaller.radius + 0.22) continue;
          smaller.active = false;
          const eliminatedRef = botGroupRefs.current[bots.indexOf(smaller)];
          if (eliminatedRef) eliminatedRef.visible = false;
          larger.radius = Math.min(4.8, larger.radius + 0.17);
          larger.score += 90;
          larger.swallowed += 1;
          larger.targetItemId = null;
          larger.think = 0;
          botCollisionChanged = true;
        }
      }
      for (const bot of bots) {
        if (!bot.active || bot.isEating) continue;
        const distance = Math.hypot(bot.x - data.x, bot.z - data.z);
        if (distance > Math.max(bot.radius, data.radius) * 0.72) continue;
        if (data.radius >= bot.radius + 0.22) {
          bot.active = false;
          const eliminatedRef = botGroupRefs.current[bots.indexOf(bot)];
          if (eliminatedRef) eliminatedRef.visible = false;
          data.radius = Math.min(4.8, data.radius + 0.19);
          data.score += 100;
          data.swallowed += 1;
          botCollisionChanged = true;
          onMessage(`You swallowed ${bot.name}! Your wormhole grew.`);
        } else if (bot.radius >= data.radius + 0.25) {
          bot.score += 100;
          bot.radius = Math.min(4.8, bot.radius + 0.15);
          bot.swallowed += 1;
          data.radius = Math.max(START_RADIUS, data.radius * 0.72);
          data.score = Math.max(0, data.score - 25);
          data.x = -1.4;
          data.z = 1.4;
          data.velocityX = 0;
          data.velocityZ = 0;
          botCollisionChanged = true;
          onMessage(`${bot.name} swallowed your smaller hole! You respawned near the city centre.`);
        }
      }
      if (botCollisionChanged) onStats({ radius: data.radius, score: data.score, swallowed: data.swallowed, bots: bots.map(({ id, name, color, score, radius, swallowed, active }) => ({ id, name, color, score, radius, swallowed, active })) });
    }

    if (playerGroupRef.current) {
      playerGroupRef.current.position.x = data.x;
      playerGroupRef.current.position.z = data.z;
      playerGroupRef.current.scale.setScalar(data.radius);
      if (playerRingRef.current) {
        const pulse = Math.max(0, Number(data.growthPulse) || 0);
        playerRingRef.current.scale.setScalar(1 + Math.sin((1 - pulse) * Math.PI) * 0.19);
        if (pulse > 0) data.growthPulse = Math.max(0, pulse - delta * 2.4);
        if (playing) playerRingRef.current.rotation.z = Math.sin(timeRef.current * 1.35) * 0.015;
      }
    }
    bots.forEach((bot, index) => {
      const ring = botRingRefs.current[index];
      if (!ring) return;
      const pulse = Math.max(0, Number(bot.growthPulse) || 0);
      ring.scale.setScalar(1 + Math.sin((1 - pulse) * Math.PI) * 0.19);
      if (pulse > 0) bot.growthPulse = Math.max(0, pulse - delta * 2.4);
    });
    if (playing && !showBots && onNetworkState) {
      networkSendElapsedRef.current += delta;
      if (networkSendElapsedRef.current >= 0.05) {
        networkSendElapsedRef.current = 0;
        onNetworkState({ x: data.x, z: data.z, radius: data.radius, score: data.score, swallowed: data.swallowed, color: customization.color });
      }
    }

    // Distance culling keeps far-away city props out of the draw list. Refresh it
    // several times per second rather than scanning the full city on every rendered frame.
    const visibleRange = Math.min(75, (graphicsQuality === 'High' ? 35 : graphicsQuality === 'Medium' ? 29 : 23) * opticFactor);
    cullingElapsedRef.current += delta;
    const cullingInterval = graphicsQuality === 'High' ? 0.1 : 0.14;
    if (!cullingInitializedRef.current || cullingElapsedRef.current >= cullingInterval) {
      cullingElapsedRef.current = 0;
      cullingInitializedRef.current = true;
      for (const item of items) {
        if (!item.group) continue;
        const vx = item.x - data.x;
        const vz = item.z - data.z;
        const wasVisible = item.group.visible;
        const range = visibleRange + (wasVisible ? 2.0 : 0);
        const withinRenderRange = (vx * vx + vz * vz) <= range * range;
        item.group.visible = item.active && (item.sinking || withinRenderRange);
      }
    }

    if (playing) {
      for (const item of items) {
        if (!item.active || !item.group) continue;
        if (item.sinking) {
          const ownerBot = item.sinkingBy && !String(item.sinkingBy).startsWith('remote:') && item.sinkingBy !== 'player' ? bots.find((bot) => bot.id === item.sinkingBy) : null;
          const remoteWallet = String(item.sinkingBy || '').startsWith('remote:') ? String(item.sinkingBy).slice(7) : '';
          const ownerRemote = remoteWallet ? remoteStateMap[remoteWallet] : null;
          const sinkTarget = ownerBot || ownerRemote || data;
          item.sinkElapsed += delta;
          const t = Math.min(1, item.sinkElapsed / 0.68);
          const ease = t * t * (3 - 2 * t);
          const pullX = sinkTarget.x - item.sinkStartX;
          const pullZ = sinkTarget.z - item.sinkStartZ;
          const pullDistance = Math.hypot(pullX, pullZ);
          const orbitRadius = Math.sin(Math.PI * ease)
            * Math.max(0.14, Math.min(0.42, item.footprint * 0.22))
            * Math.min(1, Math.max(0.35, pullDistance / 5));
          const spiralAngle = ease * Math.PI * 3.2 + item.randomSeed * Math.PI * 2;
          const baseX = THREE.MathUtils.lerp(item.sinkStartX, sinkTarget.x, ease);
          const baseZ = THREE.MathUtils.lerp(item.sinkStartZ, sinkTarget.z, ease);
          item.group.position.x = baseX + Math.cos(spiralAngle) * orbitRadius;
          item.group.position.z = baseZ + Math.sin(spiralAngle) * orbitRadius;
          item.group.position.y = 0.02 + Math.sin(Math.PI * ease) * 0.13 - ease * (0.72 + Math.min(0.24, item.height * 0.025));
          item.group.rotation.y = spiralAngle * 0.72;
          item.group.rotation.z = ease * 0.48;
          item.group.rotation.x = ease * 0.24;
          item.group.scale.setScalar(Math.max(0.001, 1 - Math.pow(ease, 1.08) * 0.985));
          if (t >= 1) {
            const wasLocalPlayer = item.sinkingBy === 'player';
            const localLedger = wasLocalPlayer ? localSwallowLedgerRef.current[item.id] : null;
            if (localLedger?.state === 'rejected') {
              item.active = true; item.sinking = false; item.sinkingBy = null; item.sinkElapsed = 0;
              item.group.visible = true; item.group.position.x = item.x; item.group.position.z = item.z;
              item.group.position.y = 0; item.group.rotation.set(0, 0, 0); item.group.scale.setScalar(1);
              delete localSwallowLedgerRef.current[item.id];
              continue;
            }
            item.active = false; item.sinking = false; item.sinkingBy = null; item.group.visible = false;
            const radiusBefore = sinkTarget.radius;
            sinkTarget.radius = Math.min(4.8, sinkTarget.radius + item.gain * 0.85);
            sinkTarget.growthPulse = 1;
            sinkTarget.score += item.points; sinkTarget.swallowed += 1;
            if (wasLocalPlayer && localLedger) {
              localLedger.completed = true; localLedger.radiusDelta = sinkTarget.radius - radiusBefore; localLedger.scoreDelta = item.points;
              if (localLedger.state === 'accepted') delete localSwallowLedgerRef.current[item.id];
            }
            if (ownerBot) {
              ownerBot.isEating = false; ownerBot.targetItemId = null; ownerBot.think = 0;
            } else if (ownerRemote) {
              ownerRemote.radius = Math.min(4.8, ownerRemote.radius + item.gain * 0.85);
              ownerRemote.score = Number(ownerRemote.score || 0) + item.points;
              ownerRemote.swallowed = Number(ownerRemote.swallowed || 0) + 1;
            }
            onStats({ radius: data.radius, score: data.score, swallowed: data.swallowed, bots: bots.map(({ id, name, color, score, radius, swallowed, active }) => ({ id, name, color, score, radius, swallowed, active })) });
            if (!ownerBot && !ownerRemote) onMessage(`${item.kind === 'lamp' ? 'Streetlight' : item.kind === 'car' ? 'Car' : item.kind === 'building' ? 'Building' : item.kind === 'railing' ? 'Iron railing' : item.kind === 'bin' ? 'Waste bin' : item.kind === 'tyre' ? 'Tyre' : item.kind === 'log' ? 'Wood log' : item.kind === 'house' || item.kind === 'bungalow' ? 'House' : item.kind === 'tree' ? 'Tree' : item.kind === 'person' ? 'Pedestrian' : item.kind === 'palm' ? 'Palm tree' : item.kind === 'rock' ? 'Rock' : 'Street prop'} swallowed! Keep growing.`);
          }
          continue;
        }
        if (data.radius < item.requiredSize) continue;
        const dxItem = item.x - data.x;
        const dzItem = item.z - data.z;
        const distance = Math.hypot(dxItem, dzItem);
        const openingRadius = data.radius * 0.91;
        // Streetlights deliberately have a larger, more forgiving capture radius so they are easy starter targets.
        const captureExtra = item.kind === 'lamp' ? 1.0 : item.kind === 'car' ? 1.55 : item.kind === 'tree' ? 0.92 : item.kind === 'person' ? 0.86 : item.kind === 'palm' ? 0.98 : item.kind === 'rock' ? 0.78 : item.kind === 'tyre' ? 0.92 : item.kind === 'log' ? 0.88 : 0.32;
        const captureDistance = openingRadius + Math.max(captureExtra, item.footprint * 0.78);
        if (distance <= captureDistance) {
          item.sinking = true;
          item.sinkingBy = 'player';
          localSwallowLedgerRef.current[item.id] = { state: 'pending', completed: false, radiusDelta: 0, scoreDelta: 0 };
          onSwallow?.(item.id);
          item.sinkElapsed = 0;
          item.sinkStartX = item.x;
          item.sinkStartZ = item.z;
          onMessage(item.kind === 'lamp' ? 'Streetlight aligned — pulling it into the hole!' : 'Aligned — pulling it into the wormhole…');
        }
      }
    }

    // Smooth follow camera keeps the player near the middle of the view.
    cameraTarget.set(data.x * WORLD_SCALE, 0.25 * WORLD_SCALE, data.z * WORLD_SCALE);
    desiredPosition.set(
      data.x * WORLD_SCALE,
      (12.8 + data.radius * 0.34) * WORLD_SCALE * opticFactor,
      (data.z + (10.2 + data.radius * 0.28) * opticFactor) * WORLD_SCALE,
    );
    camera.position.lerp(desiredPosition, 1 - Math.pow(0.001, delta));
    camera.lookAt(cameraTarget);
  });

  return (
    <>
      <ambientLight intensity={0.72} />
      <hemisphereLight args={['#eaf7ff', '#536b58', 1.05]} />
      <directionalLight position={[36, 50, 24]} intensity={2.25} color="#fff1d8" castShadow={graphicsQuality === 'High' && zoomOptic !== 8} shadow-mapSize-width={512} shadow-mapSize-height={512} shadow-camera-left={-88} shadow-camera-right={88} shadow-camera-top={88} shadow-camera-bottom={-88} shadow-bias={-0.0002} />
      <directionalLight position={[-40, 26, -36]} intensity={0.72} color="#83dfff" />
      <directionalLight position={[8, 18, 48]} intensity={0.28} color="#d7f3ff" />
      <fog attach="fog" args={[graphicsQuality === 'High' ? '#b1cbd0' : '#a9c3c8', 155, 350]} />
      <group scale={WORLD_SCALE}>
        <CityFloor highQuality={graphicsQuality === 'High'} items={items} graphicsQuality={graphicsQuality} />
        {items.map((item) => <CityObject key={item.id} item={item} highQuality={graphicsQuality === 'High' && zoomOptic !== 8} />)}
        <InstancedBuildingWindows items={items} />
        <InstancedBuildingAccents items={items} enabled={graphicsQuality !== 'Low'} />
        <InstancedTreeCrowns items={items} quality={graphicsQuality} />
        <CityAtmosphere quality={graphicsQuality} />
        {showBots && bots.map((bot, index) => bot.active ? (
          <Wormhole key={bot.id} color={bot.color} radius={bot.radius} groupRef={(node) => { botGroupRefs.current[index] = node; if (node) { node.position.x = bot.x; node.position.z = bot.z; node.scale.setScalar(bot.radius); } }} ringRef={(node) => { botRingRefs.current[index] = node; }} />
        ) : null)}
        {!showBots && livePlayers.filter((entry) => !sameAddress(entry.wallet, localWalletAddress) && Number.isFinite(Number(entry.x)) && Number.isFinite(Number(entry.z))).map((entry) => {
          const key = String(entry.wallet || '').toLowerCase();
          return <Wormhole key={key} color={entry.color || '#5bdbf4'} radius={Number(entry.radius) || START_RADIUS} groupRef={(node) => { if (node) remoteGroupRefs.current[key] = node; else delete remoteGroupRefs.current[key]; }} ringRef={(node) => { if (node) remoteRingRefs.current[key] = node; else delete remoteRingRefs.current[key]; }} />;
        })}
        <Wormhole color={customization.color} radius={player.current.radius} groupRef={playerGroupRef} ringRef={playerRingRef} rimStyle={customization.rimStyle} />
      </group>
    </>
  );
});

const SHOP_STYLES = `
.wormhole-game{position:relative;isolation:isolate;color:#e7f2f5;background:#08131e;border:1px solid rgba(168,204,215,.16);border-radius:22px;overflow:hidden;box-shadow:0 18px 60px rgba(2,8,15,.24)}
.wormhole-top-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
.wormhole-customization-toggle{border:1px solid rgba(91,219,244,.38);border-radius:9px;padding:9px 12px;background:#142735;color:#e8fcff;font-size:11px;font-weight:900;cursor:pointer}
.wormhole-customization-toggle:hover{border-color:#5bdbf4;background:#1b394a}
.wormhole-shop-overlay,.wormhole-info-overlay{position:absolute;inset:0;z-index:40;display:flex;justify-content:flex-end;background:rgba(2,7,13,.65);backdrop-filter:blur(5px)}
.wormhole-shop{box-sizing:border-box;width:min(420px,94%);height:100%;max-height:100%;overflow-y:auto;padding:20px;color:#e7f2f5;background:#101c28;border:1px solid rgba(91,219,244,.24);border-right:0;border-radius:18px 0 0 18px;box-shadow:-18px 0 60px rgba(0,0,0,.38)}
.wormhole-shop-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:16px}
.wormhole-shop-title-wrap h3{margin:0 0 6px;color:#f0fbff;font-size:21px;font-weight:950}
.wormhole-shop-note{color:#9ab5c1;font-size:11px;line-height:1.5}
.wormhole-shop-close{flex:0 0 auto;width:36px;height:36px;border:1px solid rgba(190,220,230,.22);border-radius:10px;background:#1b2d3a;color:#f2fbff;font-size:22px;cursor:pointer}
.wormhole-shop-grid{display:flex;flex-direction:column;gap:12px}
.wormhole-shop-item{min-width:0;padding:14px;border:1px solid rgba(186,218,228,.14);border-radius:14px;background:linear-gradient(140deg,rgba(20,36,50,.96),rgba(13,27,39,.96))}
.wormhole-shop-item-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 8px}
.wormhole-shop-item h4{margin:0;color:#effcff;font-size:13px}
.wormhole-shop-price{flex:0 0 auto;color:#93e7c8;font-size:11px;font-weight:950;letter-spacing:.04em}
.wormhole-shop-item p{margin:0 0 12px;color:#9ab5c1;font-size:11px;line-height:1.5}
.wormhole-shop-button{width:100%;min-height:38px;padding:9px 10px;border:1px solid rgba(91,219,244,.3);border-radius:9px;color:#eafcff;background:rgba(91,219,244,.1);font-size:11px;font-weight:850;cursor:pointer;touch-action:manipulation}
.wormhole-shop-button:hover{border-color:#5bdbf4;background:rgba(91,219,244,.18)}
.wormhole-shop-status{margin:14px 0 0;padding:11px;border:1px solid rgba(255,199,87,.24);border-radius:10px;color:#f7d991;background:rgba(255,199,87,.07);font-size:10px;line-height:1.55}
.wh-colour-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.wh-colour-option{min-width:0;display:flex;flex-direction:column;align-items:center;gap:6px;padding:9px 4px;border:1px solid rgba(186,218,228,.14);border-radius:10px;color:#c5d9e0;background:rgba(5,16,25,.55);font-size:9px;cursor:pointer}
.wh-colour-option.active{border-color:#5bdbf4;background:rgba(91,219,244,.11);color:#fff}
.wh-colour-dot{width:22px;height:22px;border-radius:50%;border:2px solid rgba(255,255,255,.55);box-shadow:0 0 12px color-mix(in srgb,var(--swatch) 45%,transparent);background:var(--swatch)}
.wh-rim-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.wh-rim-option{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px;border:1px solid rgba(186,218,228,.14);border-radius:10px;background:rgba(5,16,25,.55);color:#d8e9ee;font-size:10px;cursor:pointer}
.wh-rim-option.active{border-color:#5bdbf4;background:rgba(91,219,244,.1)}
.wh-rim-icon{font-size:18px;color:var(--rim-colour)}
.wh-inventory{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 13px;margin:10px 0;border-radius:10px;background:rgba(91,219,244,.07);border:1px solid rgba(91,219,244,.18);font-size:11px}
.wh-menu-shell{position:absolute;inset:0;z-index:20;display:flex;align-items:center;justify-content:flex-start;padding:clamp(14px,3vw,34px);background:linear-gradient(90deg,rgba(3,10,18,.96) 0%,rgba(4,14,23,.83) 42%,rgba(4,14,23,.16) 100%);pointer-events:none}
.wh-menu-card{width:min(440px,100%);max-height:100%;overflow:auto;padding:clamp(20px,3vw,32px);border:1px solid rgba(120,225,243,.22);border-radius:22px;background:rgba(7,19,30,.9);box-shadow:0 24px 80px rgba(0,0,0,.35);backdrop-filter:blur(13px);pointer-events:auto}
.wh-eyebrow{display:inline-flex;align-items:center;gap:7px;color:#82e7f5;font-size:10px;font-weight:950;letter-spacing:.16em;text-transform:uppercase}
.wh-live-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#72e6b4;box-shadow:0 0 12px rgba(114,230,180,.7)}
.wh-menu-title{margin:13px 0 9px;font-size:clamp(32px,5vw,52px);line-height:.98;font-weight:1000;letter-spacing:-.06em;color:#f4fcff}
.wh-menu-title span{color:#5bdbf4}
.wh-menu-copy{margin:0 0 20px;color:#acc4ce;font-size:13px;line-height:1.6}
.wh-player-label{display:block;margin-bottom:6px;color:#91adb8;font-size:10px;font-weight:850;letter-spacing:.12em;text-transform:uppercase}
.wh-player-input,.wh-quality-select{width:100%;box-sizing:border-box;min-height:42px;padding:10px 12px;border:1px solid rgba(190,220,230,.22);border-radius:10px;color:#eefaff;background:#0b1824;outline:none}
.wh-menu-actions{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:14px}
.wh-menu-primary,.wh-menu-secondary,.wh-menu-link{min-height:43px;border:1px solid rgba(91,219,244,.25);border-radius:10px;padding:11px 13px;color:#effcff;background:rgba(91,219,244,.09);font-size:11px;font-weight:950;cursor:pointer;transition:transform .15s ease,border-color .15s ease,background .15s ease}
.wh-menu-primary{grid-column:1/-1;background:linear-gradient(100deg,#5bdbf4,#8ce7f3);border:0;color:#04202b;font-size:12px;box-shadow:0 6px 24px rgba(91,219,244,.18)}
.wh-menu-primary:hover,.wh-menu-secondary:hover,.wh-menu-link:hover{transform:translateY(-1px);border-color:#8de8f5}
.wh-menu-secondary:hover{background:rgba(91,219,244,.15)}
.wh-map-card{display:grid;gap:0;margin-top:16px;overflow:hidden;border:1px solid rgba(186,218,228,.16);border-radius:14px;background:rgba(235,249,250,.035);box-shadow:0 12px 30px rgba(0,0,0,.18)}
.wh-map-art{position:relative;display:block;width:100%;height:auto;aspect-ratio:16/9;overflow:hidden;background:#132b36;box-shadow:inset 0 0 24px rgba(91,219,244,.12)}
.wh-map-art img{display:block;width:100%;height:100%;object-fit:cover;object-position:center center}
.wh-map-art:after{content:"";position:absolute;inset:45% 0 0;background:linear-gradient(180deg,transparent,rgba(3,10,18,.58));pointer-events:none}
.wh-map-art span{position:absolute;z-index:1;left:11px;bottom:10px;padding:4px 7px;border:1px solid rgba(216,250,255,.25);border-radius:6px;background:rgba(3,16,25,.76);font-size:8px;font-weight:950;letter-spacing:.1em;color:#d8faff}
.wh-map-meta{padding:11px 13px}
.wh-map-meta strong{display:block;color:#f1fbff;font-size:12px;margin-bottom:4px}
.wh-map-meta small{display:block;color:#92aeb9;font-size:10px;line-height:1.5}
.wh-payment-status{margin:10px 0 0;padding:9px 11px;border:1px solid rgba(91,219,244,.18);border-radius:9px;background:rgba(91,219,244,.06);color:#c7e8f3;font-size:10px;line-height:1.45}
.wh-menu-utility{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:15px}
.wh-menu-utility label{display:block;color:#93acb7;font-size:9px;font-weight:850;letter-spacing:.1em;text-transform:uppercase;margin-bottom:6px}
.wh-menu-links{display:flex;gap:16px;flex-wrap:wrap;margin-top:18px}
.wh-menu-links button{padding:0;border:0;color:#819eaa;background:none;font-size:10px;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
.wh-game-topbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;background:#101c28;border-bottom:1px solid rgba(192,220,226,.1)}
.wh-game-topbar strong{font-size:12px;letter-spacing:.14em;color:#f0f7f8}
.wh-game-topbar span{display:block;margin-top:4px;color:#91adb8;font-size:9px;letter-spacing:.08em}
.wh-top-buttons{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
.wh-top-buttons button{border:1px solid rgba(91,219,244,.27);border-radius:9px;padding:9px 10px;color:#e8fcff;background:#142735;font-size:10px;font-weight:900;cursor:pointer}
.wh-end-screen{position:absolute;inset:0;z-index:25;display:grid;place-items:center;padding:18px;background:rgba(3,8,16,.76);backdrop-filter:blur(4px)}
.wh-info-card{box-sizing:border-box;width:min(420px,calc(100% - 28px));max-height:80%;overflow:auto;margin:auto;padding:24px;border:1px solid rgba(129,220,235,.22);border-radius:18px;background:#0b1722;color:#e9faff;box-shadow:0 20px 60px rgba(0,0,0,.4)}
.wh-info-card h2{margin:0 0 10px;font-size:22px}
.wh-info-card p{color:#a5c3ce;font-size:12px;line-height:1.7}
.wh-info-card button{width:100%;margin-top:8px;border:1px solid rgba(91,219,244,.3);border-radius:10px;background:rgba(91,219,244,.12);color:#e9fbff;padding:11px 14px;font-size:11px;font-weight:900;cursor:pointer}
.wormhole-controls-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;background:#101c28;border-top:1px solid rgba(192,220,226,.08)}
.wormhole-game .wormhole-controls-hint{position:static;max-width:none;padding:7px 10px;color:#d3e7ec;background:rgba(8,19,29,.82);border:1px solid rgba(191,222,230,.14);border-radius:9px;font-size:10px;line-height:1.45}
.wormhole-mobile-controls{display:none;align-items:center;gap:10px;color:#9ab5c1;font-size:9px;font-weight:850;letter-spacing:.06em}
.wormhole-game .wormhole-joystick{position:relative;left:auto;bottom:auto;flex:0 0 76px;width:76px;height:76px;touch-action:none;box-shadow:inset 0 0 0 7px rgba(245,253,254,.08)}
.wormhole-joystick-knob{will-change:transform}
.wormhole-viewport canvas{-webkit-tap-highlight-color:transparent;touch-action:pan-y}
.wormhole-viewport{position:relative;overflow:hidden;touch-action:pan-y}
.wormhole-game .wormhole-message{position:relative;max-width:none;min-height:18px;margin:0;padding:8px 12px;border:0;border-radius:0;color:#b9dce7;background:#101c28;font-size:11px;line-height:1.45;text-align:center;pointer-events:none}
.wormhole-shop-button:disabled{opacity:.55;cursor:not-allowed}
@media(max-width:640px){.wormhole-game{border-radius:15px}.wh-menu-shell{padding:12px;background:rgba(3,10,18,.54);align-items:flex-end}.wh-menu-card{width:100%;padding:19px;max-height:97%;border-radius:18px}.wh-menu-title{font-size:38px}.wh-menu-copy{font-size:12px;margin-bottom:15px}.wh-map-card{margin-top:12px}.wh-menu-utility{margin-top:11px}.wh-menu-links{gap:12px;margin-top:14px}.wh-menu-actions{margin-top:11px}.wh-game-topbar{padding:11px;align-items:flex-start}.wh-game-topbar strong{font-size:10px}.wh-top-buttons{gap:5px}.wh-top-buttons button{padding:8px 7px;font-size:9px}.wormhole-shop{width:100%;padding:15px;border-radius:16px 0 0 16px}.wh-colour-grid{grid-template-columns:repeat(4,minmax(0,1fr))}.wormhole-controls-row{flex-direction:column;align-items:stretch}.wormhole-game .wormhole-controls-hint{text-align:center;font-size:9px}.wormhole-mobile-controls{display:flex;justify-content:center}}
@media(prefers-reduced-motion:reduce){.wormhole-game *{transition:none!important}}
.wh-entry-notice{display:grid;gap:5px;margin:12px 0;padding:12px 13px;border:1px solid rgba(85,218,245,.2);border-radius:12px;background:linear-gradient(135deg,rgba(24,61,82,.55),rgba(11,22,37,.78));font-size:11px;color:#c7e8f3}.wh-entry-notice>strong{font-size:10px;letter-spacing:.12em;color:#66e0f4}.wh-entry-notice>span{line-height:1.45}.wh-entry-notice>small{margin-top:3px;color:#ffcf7b}.wh-player-slots{margin:12px 0;padding:12px;border:1px solid rgba(101,211,237,.18);border-radius:12px;background:rgba(5,17,29,.55)}.wh-player-slots-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:9px}.wh-player-slots-head strong{font-size:10px;letter-spacing:.12em;color:#d8f5fb}.wh-player-slots-head span{font-size:10px;font-weight:800;color:#6be2f4}.wh-player-slot-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}.wh-player-slot{min-width:0;padding:9px 8px;border-radius:9px;background:rgba(24,40,55,.7);border:1px solid rgba(143,174,198,.15);font-size:10px;line-height:1.35;color:#a4b8c7}.wh-player-slot.is-local{border-color:rgba(82,221,177,.4);background:rgba(24,95,82,.18);color:#d5fff1}.wh-player-slot b{display:block;margin:5px 0 0;font-size:8px;letter-spacing:.06em;color:#70e9c3}.wh-slot-dot{display:inline-block;width:6px;height:6px;border-radius:50%;margin-right:5px;background:#53687a}.is-local .wh-slot-dot{background:#65e2b0;box-shadow:0 0 9px #65e2b0}.wh-player-slots>p{font-size:10px;line-height:1.5;color:#9fb9c9;margin:10px 0 0}.wh-pool-example{margin:12px 0;padding:12px 13px;border:1px solid rgba(255,199,104,.24);border-radius:12px;background:rgba(78,53,17,.13)}.wh-pool-example>strong{font-size:10px;letter-spacing:.12em;color:#ffd17f}.wh-pool-example>div{display:flex;justify-content:space-between;gap:12px;margin-top:8px;font-size:11px;color:#bfd0de}.wh-pool-example b{font-variant-numeric:tabular-nums;color:#fff;font-weight:900}.wh-weekly-panel{margin-top:13px;padding:13px;border:1px solid rgba(150,140,255,.24);border-radius:14px;background:linear-gradient(135deg,rgba(31,34,68,.72),rgba(8,18,30,.88));}.wh-weekly-panel-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:9px}.wh-weekly-panel-head small{display:block;color:#9d9cff;font-size:9px;font-weight:900;letter-spacing:.14em}.wh-weekly-panel-head h3{margin:3px 0 0;font-size:13px;font-weight:1000;letter-spacing:.04em;color:#f3f6ff}.wh-weekly-panel-head>span{flex:0 0 auto;padding:4px 7px;border-radius:6px;background:rgba(120,111,255,.16);font-size:8px;font-weight:900;letter-spacing:.1em;color:#c6c0ff}.wh-weekly-entries{display:grid;gap:5px}.wh-weekly-entry{display:grid;grid-template-columns:25px minmax(0,1fr) auto;align-items:center;gap:9px;padding:8px 9px;border-radius:8px;background:rgba(5,11,24,.66);border:1px solid rgba(180,190,230,.09)}.wh-weekly-rank{display:grid;place-items:center;width:22px;height:22px;border-radius:7px;background:#24264d;color:#c8c6ff;font-size:11px;font-weight:1000}.wh-weekly-entry:nth-child(1) .wh-weekly-rank{background:#775c20;color:#ffe19a}.wh-weekly-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;font-weight:800;color:#e4f2ff}.wh-weekly-entry>strong{font-size:13px;font-weight:1000;color:#79f0d5;font-variant-numeric:tabular-nums}.wh-weekly-empty{margin:0;padding:9px;border-radius:8px;background:rgba(7,13,26,.65);color:#aab9cf;font-size:11px;line-height:1.5}.wh-weekly-disclaimer{margin:8px 0 0;color:#8ea4ba;font-size:9px;line-height:1.45}.wh-personal-best{display:grid;grid-template-columns:1fr auto;gap:3px 10px;align-items:center;margin-top:10px;padding:12px;border:1px solid rgba(71,222,186,.19);border-radius:11px;background:rgba(9,59,54,.22)}.wh-personal-best>span{font-size:9px;font-weight:900;letter-spacing:.1em;color:#73ddbd}.wh-personal-best>strong{grid-row:span 2;font-size:23px;font-weight:1000;color:#c5ffeb;font-variant-numeric:tabular-nums}.wh-personal-best>small{font-size:9px;color:#96b9b1}.wh-result-split{margin:12px 0}.wh-result-leaderboard{margin:12px 0}.wh-claim-prize-disabled{width:100%;margin:8px 0;padding:12px;border:1px solid rgba(255,203,119,.24);border-radius:10px;background:rgba(100,73,24,.2);color:#ffe0a1;font-weight:1000;font-size:11px;letter-spacing:.06em;opacity:.65;cursor:not-allowed}
`

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

function getWeekKey(date = new Date()) {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const daysSinceMonday = (monday.getDay() + 6) % 7;
  monday.setDate(monday.getDate() - daysSinceMonday);
  return `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
}

function readWeeklyTop3() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(WEEKLY_LEADERBOARD_KEY) || 'null');
    return saved?.weekKey === getWeekKey() && Array.isArray(saved.entries) ? saved.entries.slice(0, 3) : [];
  } catch { return []; }
}

function readPracticeBests() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(PRACTICE_BEST_KEY) || '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch { return {}; }
}

const normalizePlayerKey = (name) => String(name || 'Player').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 18) || 'player';

function playerFacingError(value) {
  const text = String(value?.message || value || '');
  if (/rejected|dismissed|denied|cancelled|canceled/i.test(text)) return 'Wallet request cancelled. No completed action was confirmed.';
  if (/paused/i.test(text)) return 'The game is temporarily paused. Please try again later.';
  if (/only .*winner|recorded winner/i.test(text)) return 'Only the match winner can claim this prize.';
  if (/not listed as a player|not a participant/i.test(text)) return 'This wallet did not enter the current match.';
  if (/already joined/i.test(text)) return 'Your wallet has already joined this lobby.';
  if (/insufficient|balance too low|not enough/i.test(text)) return 'Your wallet may not have enough ASE for this action.';
  if (/receipt|rpc|fetch|policy|contract|initializ|invalid match|not found|read failed|connection|method/i.test(text)) return 'Game status is updating. Please wait a moment and check again before repeating a payment.';
  return 'That action could not be completed. Please wait a moment and try again.';
}

export default function WormholeCity({
  onExit = () => {},
  contract = null,
  contractAddress = '',
  walletConnected = false,
  walletAddress = '',
  walletNativeAddress = '',
  openConnect = () => {},
  waitForReceipt = null,
  refreshBalance = () => {},
}) {
  const contractRef = useRef(contract);
  contractRef.current = contract;
  const [screen, setScreen] = useState('menu');
  const [roundMode, setRoundMode] = useState('practice');
  const [lobbySeconds, setLobbySeconds] = useState(LOBBY_COUNTDOWN_SECONDS);
  const [lobbyCountdownActive, setLobbyCountdownActive] = useState(false);
  const [lobbyStatus, setLobbyStatus] = useState('Join the lobby preview to see the 2-minute countdown.');
  const [liveCompetitors, setLiveCompetitors] = useState([]);
  const [realtimeStatus, setRealtimeStatus] = useState('not-configured');
  const [realtimeReconnectTick, setRealtimeReconnectTick] = useState(0);
  const liveSocketRef = useRef(null);
  const livePlayersRef = useRef({});
  const remoteSwallowEventsRef = useRef([]);
  const localSwallowAcksRef = useRef([]);
  const [arenaRooms, setArenaRooms] = useState([]);
  const [roomClockNowMs, setRoomClockNowMs] = useState(() => Date.now());
  const [arenaRoomsStatus, setArenaRoomsStatus] = useState('checking');
  const arenaRoomsRefreshBusyRef = useRef(false);
  const [weeklyTop3, setWeeklyTop3] = useState(readWeeklyTop3);
  const [weeklyLeaderboardStatus, setWeeklyLeaderboardStatus] = useState('loading');
  const [practiceBests, setPracticeBests] = useState(readPracticeBests);
  const [chainPolicy, setChainPolicy] = useState(null);
  const [chainStatus, setChainStatus] = useState('checking');
  const [chainError, setChainError] = useState('');
  const [pendingPracticeRaw, setPendingPracticePayment] = useState(readPendingPracticePayment);
  const [chainBusy, setChainBusy] = useState(false);
  const [practiceRecoveryTick, setPracticeRecoveryTick] = useState(0);
  const [chainInventory, setChainInventory] = useState(null);
  const [chainPractice, setChainPractice] = useState(null);
  const [activeChainMatchId, setActiveChainMatchId] = useState('');
  const [chainMatch, setChainMatch] = useState(null);
  const [scoreSubmitStatus, setScoreSubmitStatus] = useState('idle');
  const [claimStatus, setClaimStatus] = useState('idle');
  const chainRoundStartedRef = useRef('');
  // Remember when the player explicitly leaves a live arena countdown for the menu.
  // Polling/restoration must not force the lobby back over the menu; Resume is explicit.
  const dismissedChainMatchRef = useRef('');
  const chainPollBusyRef = useRef(false);
  const autoPracticeRecoveryRef = useRef('');
  const practiceStartRequestedRef = useRef(false);
  const chainLastLeaderboardRefreshRef = useRef('');
  const submitOnchainScoreRef = useRef(null);
  const [resetToken, setResetToken] = useState(1);
  const [timeLeft, setTimeLeft] = useState(ROUND_SECONDS);
  const [submissionClockNow, setSubmissionClockNow] = useState(() => Math.floor(Date.now() / 1000));
  const [playing, setPlaying] = useState(false);
  const [hud, setHud] = useState({ radius: START_RADIUS, score: 0, swallowed: 0, bots: PRACTICE_BOT_DEFS.map((bot) => ({ ...bot, score: 0, radius: START_RADIUS, swallowed: 0 })) });
  const [message, setMessage] = useState('Guide your wormhole across the city and line up objects to swallow them.');
  const [shopOpen, setShopOpen] = useState(false);
  const [infoPanel, setInfoPanel] = useState('');
  const [speedBoostActive, setSpeedBoostActive] = useState(false);
  const [speedBoostSeconds, setSpeedBoostSeconds] = useState(0);
  const [chainBoostEndsAt, setChainBoostEndsAt] = useState(0);
  const [customization, setCustomization] = useState(readCustomization);
  const [playerName, setPlayerName] = useState(() => {
    try { return window.localStorage.getItem(PLAYER_NAME_KEY) || 'Player'; } catch { return 'Player'; }
  });
  const [graphicsQuality, setGraphicsQuality] = useState(getInitialGraphicsQuality);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const audioContextRef = useRef(null);
  const lastSoundSwallowRef = useRef(0);
  const [zoomOptic, setZoomOptic] = useState(2);
  const [joystick, setJoystick] = useState({ x: 0, y: 0 });
  const touchInputRef = useRef({ active: false, x: 0, z: 0 });
  const mouseInputRef = useRef({ active: false, x: 0, y: 0 });
  const joystickRef = useRef(null);
  const draggingRef = useRef(false);
  const recordedRoundRef = useRef('');
  const currentPracticeBest = Number(practiceBests[normalizePlayerKey(playerName)] || 0);
  const isPlaying = screen === 'game' && playing;
  const playCollectSound = useCallback(() => {
    const context = audioContextRef.current;
    if (!context || context.state !== 'running') return;
    const now = context.currentTime;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(390, now);
    oscillator.frequency.exponentialRampToValueAtTime(760, now + 0.11);
    oscillator.frequency.exponentialRampToValueAtTime(610, now + 0.19);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.065, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.23);
  }, []);

  const toggleGameSound = useCallback(() => {
    if (soundEnabled) {
      setSoundEnabled(false);
      audioContextRef.current?.suspend?.();
      return;
    }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      setMessage('Sound is not supported by this browser.');
      return;
    }
    try {
      if (!audioContextRef.current) audioContextRef.current = new AudioContextClass();
      audioContextRef.current.resume().then(() => {
        setSoundEnabled(true);
      }).catch(() => setMessage('Tap SOUND again to enable audio on this device.'));
    } catch {
      setMessage('Sound could not be enabled on this device.');
    }
  }, [soundEnabled]);

  useEffect(() => {
    if (!soundEnabled) {
      lastSoundSwallowRef.current = hud.swallowed;
      return;
    }
    if (isPlaying && hud.swallowed > lastSoundSwallowRef.current) playCollectSound();
    lastSoundSwallowRef.current = hud.swallowed;
  }, [hud.swallowed, isPlaying, soundEnabled, playCollectSound]);

  useEffect(() => () => {
    const context = audioContextRef.current;
    if (context && context.state !== 'closed') context.close().catch(() => {});
    audioContextRef.current = null;
  }, []);

  const liveWalletAddress = String(walletNativeAddress || walletAddress || '').trim();
  const pendingPracticePayment = pendingPracticeRaw && liveWalletAddress
    && sameAddress(pendingPracticeRaw.address, liveWalletAddress)
    && (!pendingPracticeRaw.contractAddress || sameAddress(pendingPracticeRaw.contractAddress, contractAddress))
    ? pendingPracticeRaw : null;
  const walletMatchStorageKey = `${ACTIVE_MATCH_STORAGE_PREFIX}${String(contractAddress || 'nocontract').toLowerCase()}:${String(liveWalletAddress || 'unconnected').toLowerCase()}`;
  const dismissedMatchStorageKey = `wormhole-city-dismissed-match:${String(contractAddress || 'nocontract').toLowerCase()}:${String(liveWalletAddress || 'unconnected').toLowerCase()}`;
  const isMatchDismissed = (matchId) => {
    const id = String(matchId || '');
    if (!id) return false;
    if (dismissedChainMatchRef.current === id) return true;
    try { return window.sessionStorage.getItem(dismissedMatchStorageKey) === id; } catch { return false; }
  };
  const clearMatchDismissal = (matchId) => {
    const id = String(matchId || '');
    if (!id || dismissedChainMatchRef.current === id) dismissedChainMatchRef.current = '';
    try { if (!id || window.sessionStorage.getItem(dismissedMatchStorageKey) === id) window.sessionStorage.removeItem(dismissedMatchStorageKey); } catch { /* session storage is optional */ }
  };
  const contractConfigured = Boolean(String(contractAddress || '').trim() && contract && typeof contract.view === 'function' && typeof contract.call === 'function');
  const policyMatchesRequestedRules = Boolean(chainPolicy && chainPolicy.initialized === true && Number(chainPolicy.entryFeeASE) === LOBBY_ENTRY_ASE && Number(chainPolicy.practiceFeeASE) === PRACTICE_ENTRY_ASE && Number(chainPolicy.minimumPlayers) === MIN_LOBBY_PLAYERS && Number(chainPolicy.submitSeconds) === SCORE_SUBMISSION_SECONDS);
  const chainContractReady = contractConfigured && chainPolicy?.initialized === true;
  const chainBoostSupported = chainPolicy?.boostActivationMethod === 'activateBoost' && Number(chainPolicy?.boostDurationSeconds) === 30 && Number(chainPolicy?.boostSpeedMultiplier) === 2;
  // Preview testing only: unlock all camera optics locally without sending optic purchase transactions.
  const ownedZoomOptics = [2, 4, 8];
  const chainOpticsSupported = chainPolicy?.opticPurchaseMethod === 'buyOptic';
  const ownedZoomOpticsKey = ownedZoomOptics.join(',');
  // New entries are gated on policy + pause state; existing score/refund/prize actions must remain available if paused.
  const chainReady = chainStatus === 'ready' && chainContractReady && policyMatchesRequestedRules && chainPolicy?.paused !== true;
  const chainPhase = String(chainMatch?.phase || chainMatch?.status || '');
  const chainPlayers = Array.isArray(chainMatch?.players) ? chainMatch.players : [];
  const localPlayerIndex = Math.max(0, chainPlayers.findIndex((address) => sameAddress(address, liveWalletAddress)));
  const spawnAngle = (localPlayerIndex / Math.max(chainPlayers.length, MIN_LOBBY_PLAYERS)) * Math.PI * 2;
  const competitiveSpawnX = roundMode === 'lobby-chain' ? Math.cos(spawnAngle) * 9 : -1.4;
  const competitiveSpawnZ = roundMode === 'lobby-chain' ? Math.sin(spawnAngle) * 9 : 1.4;
  const activeOpenRoom = arenaRooms.find((room) => room.isOpenLobby) || null;
  const realtimeTargetMatchId = activeChainMatchId && ['lobby', 'playing'].includes(chainPhase)
    ? String(activeChainMatchId)
    : (screen === 'menu' ? String(activeOpenRoom?.id || '') : '');
  // Keep one socket for the same match while the player moves between menu, lobby,
  // and game. Reconnecting on each screen transition can trigger stale close events.
  const realtimeScreenActive = ['menu', 'lobby', 'game'].includes(screen);
  const walletHasSubmittedScore = Boolean(liveWalletAddress && Object.keys(chainMatch?.runs || {}).some((address) => sameAddress(address, liveWalletAddress)));
  const isChainParticipant = Boolean(liveWalletAddress && chainPlayers.some((address) => sameAddress(address, liveWalletAddress)));
  const isChainWinner = Boolean(chainMatch?.winner && liveWalletAddress && sameAddress(chainMatch.winner, liveWalletAddress));
  const ownPayoutWei = payoutWeiForAddress(chainMatch, liveWalletAddress);
  const ownPayoutASE = Number(chainMatch?.payoutsASE?.[liveWalletAddress] ?? 0);
  const currentMatchNeedsResolution = Boolean(activeChainMatchId && (!chainMatch ||
    ['lobby', 'playing', 'submitting'].includes(chainPhase) ||
    ((chainPhase === 'refunding' || chainPhase === 'settled') && ownPayoutWei > 0n && claimStatus !== 'claimed')
  ));
  const chainMatchCountdown = chainMatch?.lobbyEndsAt ? Math.max(0, Math.ceil(Number(chainMatch.lobbyEndsAt) - Date.now() / 1000)) : lobbySeconds;
  const submissionSecondsRemaining = chainMatch?.submitEndsAt
    ? Math.max(0, Math.ceil(Number(chainMatch.submitEndsAt) - submissionClockNow))
    : Math.max(0, Number(chainPolicy?.submitSeconds || SCORE_SUBMISSION_SECONDS));
  const scoreSubmissionWindowOpen = Boolean(chainMatch?.endsAt && chainMatch?.submitEndsAt
    && submissionClockNow >= Number(chainMatch.endsAt) && submissionSecondsRemaining > 0);
  const showScoreSubmissionPanel = chainPhase === 'submitting'
    || (!['settled', 'refunding'].includes(chainPhase) && scoreSubmissionWindowOpen && !playing);

  useEffect(() => {
    if (roundMode !== 'lobby-chain' || !activeChainMatchId) return undefined;
    const tick = () => setSubmissionClockNow(Math.floor(Date.now() / 1000));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [roundMode, activeChainMatchId]);

  useEffect(() => {
    if (!ownedZoomOptics.includes(zoomOptic)) setZoomOptic(2);
  }, [ownedZoomOpticsKey, zoomOptic]);

  const readChain = useCallback(async (method, args = []) => {
    if (!contractConfigured) throw new Error('Wormhole City is still preparing. Please try again shortly.');
    let lastError;
    // Public RPC requests can fail briefly; retry reads before changing connection state.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const result = await contractRef.current.view(method, args);
        return normalizeViewValue(result);
      } catch (error) {
        lastError = error;
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
      }
    }
    throw lastError || new Error('Asentum RPC read failed.');
  }, [contractConfigured]);

  const sendChainTransaction = useCallback(async (method, args = [], valueWei = '0') => {
    if (!contractConfigured) throw new Error('Wormhole City is still preparing. Please try again shortly.');
    if (pendingPracticePayment && ['joinMatch', 'buyBoost', 'activateBoost', 'buyColor', 'buyRim', 'buyOptic'].includes(method)) throw new Error(`A previous practice transaction still needs confirmation (${pendingPracticePayment.txHash}). Check/resume it before sending another paid transaction.`);
    if (!walletConnected) {
      openConnect();
      throw new Error('Connect your Asentum or AseVault wallet, then press the action again.');
    }
    if (chainPolicy?.paused === true && ['joinMatch', 'payPractice', 'buyBoost', 'buyColor', 'buyRim', 'buyOptic'].includes(method)) throw new Error('The game is temporarily paused. No payment was taken.');
    setChainBusy(true);
    setChainError('');
    let txHash = '';
    let confirmedRevert = false;
    try {
      txHash = await contractRef.current.call(method, args, String(valueWei));
      if (!txHash || typeof txHash !== 'string') throw new Error('Wallet did not return a transaction hash. Check the wallet before retrying.');

      // Save the hash immediately. If receipt polling fails, the player can check this same
      // transaction and resume practice without sending a second 5 ASE payment.
      if (['payPractice', 'startPractice'].includes(method)) {
        const pending = { method, txHash, address: liveWalletAddress, contractAddress, createdAt: Date.now() };
        try { window.localStorage.setItem(PENDING_PRACTICE_STORAGE_KEY, JSON.stringify(pending)); } catch { /* storage is optional */ }
        setPendingPracticePayment(pending);
      }

      const receipt = waitForReceipt ? await waitForReceipt(txHash, 60000) : null;
      if (waitForReceipt && !receipt) throw new Error(`No receipt returned for ${txHash}.`);
      if (receipt && receipt.success !== true) {
        confirmedRevert = true;
        if (['payPractice', 'startPractice'].includes(method)) { clearPendingPracticePayment(); setPendingPracticePayment(null); }
        throw new Error(`Transaction was included but did not succeed: ${receipt.error || receipt.reason || txHash}`);
      }
      if (['payPractice', 'startPractice'].includes(method)) { clearPendingPracticePayment(); setPendingPracticePayment(null); }
      refreshBalance?.();
      return { txHash, receipt };
    } catch (error) {
      let message = String(error?.message || error);
      if (['payPractice', 'startPractice'].includes(method) && txHash && !confirmedRevert) {
        const pending = { method, txHash, address: liveWalletAddress, contractAddress, createdAt: Date.now() };
        try { window.localStorage.setItem(PENDING_PRACTICE_STORAGE_KEY, JSON.stringify(pending)); } catch { /* storage is optional */ }
        setPendingPracticePayment(pending);
        message = 'Payment submitted. Waiting for confirmation; Cartoon Town will open automatically when ready. No second 5 ASE payment will be sent.';
        const recoverable = new Error(message);
        recoverable.txHash = txHash;
        setChainError(message);
        throw recoverable;
      }
      setChainError(message);
      throw error;
    } finally {
      setChainBusy(false);
    }
  }, [contractConfigured, walletConnected, openConnect, waitForReceipt, refreshBalance, chainPolicy?.paused, liveWalletAddress, contractAddress, pendingPracticePayment]);

  const refreshChainProfile = useCallback(async () => {
    if (!contractConfigured) {
      setChainStatus('missing-address');
      setChainPolicy(null);
      return null;
    }
    try {
      // The policy read is the connection check. Optional wallet-profile reads must
      // not flip a reachable contract into CONNECTION ERROR.
      const policy = await readChain('getPolicy');
      setChainPolicy(policy);

      let profileSyncFailed = false;
      if (walletConnected && liveWalletAddress) {
        try {
          const [inventory, practice] = await Promise.all([
            readChain('getInventory', [liveWalletAddress]),
            readChain('getPractice', [liveWalletAddress]),
          ]);
          setChainInventory(inventory);
          setChainPractice(practice);
          const boostEndsAt = Number(inventory?.boostEndsAt || 0);
          const boostRemaining = Math.max(0, Number(inventory?.boostRemainingSeconds || 0));
          setChainBoostEndsAt(boostEndsAt);
          setSpeedBoostActive(inventory?.boostActive === true && boostRemaining > 0);
          setSpeedBoostSeconds(boostRemaining);
          const ownedColorIds = ['cyan', ...((Array.isArray(inventory?.colors) ? inventory.colors : [0]).map((id) => COLOR_OPTIONS[Number(id)]?.id).filter(Boolean))];
          const ownedRimIds = (Array.isArray(inventory?.rims) ? inventory.rims : [0]).map((id) => RIM_OPTIONS[Number(id) - 1]?.id).filter(Boolean);
          setCustomization((current) => {
            const ownedColors = [...new Set(ownedColorIds)];
            const colorId = ownedColors.includes(current.colorId) ? current.colorId : 'cyan';
            const color = COLOR_OPTIONS.find((item) => item.id === colorId)?.color || DEFAULT_CUSTOMIZATION.color;
            const rimStyle = current.rimStyle === 'plain' || ownedRimIds.includes(current.rimStyle) ? current.rimStyle : 'plain';
            return { ...current, boosts: Math.max(0, Number(inventory?.boosts) || 0), ownedColors, ownedRims: [...new Set(ownedRimIds)], colorId, color, rimStyle };
          });
        } catch {
          profileSyncFailed = true;
          // Policy has already been read successfully. Keep the contract status accurate
          // and let the next poll retry the wallet-specific inventory/session reads.
          setChainError('Your inventory is updating. Please wait a moment before making another purchase.');
        }
      } else {
        setChainInventory(null);
        setChainPractice(null);
        setChainBoostEndsAt(0);
        setSpeedBoostActive(false);
        setSpeedBoostSeconds(0);
        setCustomization((current) => ({ ...current, boosts: 0, ownedColors: ['cyan'], ownedRims: [], colorId: 'cyan', color: DEFAULT_CUSTOMIZATION.color, rimStyle: 'plain' }));
      }

      if (!profileSyncFailed) setChainError('');
      if (!policy?.initialized) setChainStatus('not-initialized');
      else if (Number(policy.entryFeeASE) !== LOBBY_ENTRY_ASE || Number(policy.practiceFeeASE) !== PRACTICE_ENTRY_ASE || Number(policy.minimumPlayers) !== MIN_LOBBY_PLAYERS || Number(policy.submitSeconds) !== SCORE_SUBMISSION_SECONDS) setChainStatus('policy-mismatch');
      else if (policy.paused) setChainStatus('paused');
      else setChainStatus('ready');
      return policy;
    } catch (error) {
      setChainStatus('read-error');
      setChainError('Wormhole City is reconnecting. Please wait a moment before making a payment.');
      return null;
    }
  }, [contractConfigured, readChain, walletConnected, liveWalletAddress]);

  const refreshOnchainLeaderboard = useCallback(async () => {
    if (!contractConfigured) {
      setWeeklyLeaderboardStatus('unavailable');
      return;
    }
    setWeeklyLeaderboardStatus('loading');
    try {
      // Render the deployed V12 contract's all-time competitive leaderboard directly.
      // No local ranking reconstruction or realtime profile override: on-chain names
      // and scores are the source of truth for this panel.
      const result = await readChain('getLeaderboards');
      if (!Array.isArray(result?.allTimeTop3)) {
        throw new Error('V12 getLeaderboards did not return an allTimeTop3 array.');
      }
      const entries = result.allTimeTop3
        .map((record, index) => {
          const wallet = String(record?.wallet || '').trim();
          const score = Number(record?.score);
          return {
            playerKey: wallet.toLowerCase() || `all-time-rank-${index + 1}`,
            wallet,
            name: String(record?.name || '').trim() || (wallet ? shortAddress(wallet) : `Player ${index + 1}`),
            score,
            matchId: String(record?.matchId || ''),
            updatedAt: record?.achievedAt ? new Date(Number(record.achievedAt) * 1000).toISOString() : '',
          };
        })
        .filter((entry) => Number.isFinite(entry.score) && entry.score >= 0);
      setWeeklyTop3(entries);
      setWeeklyLeaderboardStatus('ready');
    } catch (error) {
      // Keep the last successful on-chain result if the RPC is temporarily unavailable.
      setWeeklyLeaderboardStatus('error');
      console.warn('Could not refresh Wormhole City all-time leaderboard:', error);
    }
  }, [contractConfigured, readChain]);

  useEffect(() => {
    try { window.localStorage.setItem(SHOP_STORAGE_KEY, JSON.stringify(customization)); } catch (error) {
      console.warn('Could not save Wormhole City preview options locally:', error);
    }
  }, [customization]);
  useEffect(() => {
    try { window.localStorage.setItem(PLAYER_NAME_KEY, playerName.trim().slice(0, 18) || 'Player'); } catch { /* local storage is optional */ }
  }, [playerName]);
  useEffect(() => {
    try { window.localStorage.setItem(GRAPHICS_KEY, graphicsQuality); } catch { /* local storage is optional */ }
  }, [graphicsQuality]);

  useEffect(() => {
    // On-chain records are authoritative for competitive scores; local preview rows are only used before the contract is configured.
    if (!chainContractReady) setWeeklyTop3(readWeeklyTop3());
  }, [chainContractReady]);

  useEffect(() => {
    if (!isPlaying) return undefined;
    const timeout = window.setTimeout(() => {
      if (roundMode === 'lobby-chain' && chainMatch?.endsAt) {
        setTimeLeft(Math.max(0, Math.ceil(Number(chainMatch.endsAt) - Date.now() / 1000)));
      } else {
        setTimeLeft((current) => Math.max(0, current - 1));
      }
    }, 1000);
    return () => window.clearTimeout(timeout);
  }, [isPlaying, timeLeft, resetToken, roundMode, chainMatch?.endsAt]);

  useEffect(() => {
    if (chainContractReady) {
      if (!speedBoostActive || !chainBoostEndsAt) {
        setSpeedBoostSeconds(0);
        return undefined;
      }
      const tick = () => {
        const remaining = Math.max(0, Math.ceil(chainBoostEndsAt - Date.now() / 1000));
        setSpeedBoostSeconds(remaining);
        if (remaining <= 0) setSpeedBoostActive(false);
      };
      tick();
      const interval = window.setInterval(tick, 250);
      return () => window.clearInterval(interval);
    }
    if (!speedBoostActive) {
      setSpeedBoostSeconds(0);
      return undefined;
    }
    const expiresAt = Date.now() + 30_000;
    setSpeedBoostSeconds(30);
    const interval = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setSpeedBoostSeconds(remaining);
      if (remaining <= 0) setSpeedBoostActive(false);
    }, 250);
    return () => window.clearInterval(interval);
  }, [speedBoostActive, chainContractReady, chainBoostEndsAt]);

  useEffect(() => {
    if (timeLeft !== 0 || screen !== 'game') return;
    setPlaying(false);
    setSpeedBoostActive(false);
    const roundKey = `${resetToken}:${roundMode}`;
    if (recordedRoundRef.current === roundKey) return;
    recordedRoundRef.current = roundKey;
    if (roundMode === 'practice') {
      const playerKey = normalizePlayerKey(playerName);
      setPracticeBests((previous) => {
        const next = { ...previous, [playerKey]: Math.max(Number(previous[playerKey] || 0), Number(hud.score || 0)) };
        try { window.localStorage.setItem(PRACTICE_BEST_KEY, JSON.stringify(next)); } catch { /* browser storage is optional */ }
        return next;
      });
      setMessage('Practice complete. Your score is saved on this device.');
    } else if (roundMode === 'lobby-chain') {
      setScoreSubmitStatus('submitting');
      setMessage(`Match ${activeChainMatchId || ''} finished. Submitting your score…`);
      void submitOnchainScoreRef.current?.();
    } else {
      const name = String(playerName.trim() || 'Player').slice(0, 18);
      const playerKey = normalizePlayerKey(name);
      setWeeklyTop3((previous) => {
        const currentWeek = getWeekKey();
        let currentEntries = previous;
        try {
          const stored = JSON.parse(window.localStorage.getItem(WEEKLY_LEADERBOARD_KEY) || 'null');
          if (stored?.weekKey !== currentWeek) currentEntries = [];
          else if (Array.isArray(stored.entries)) currentEntries = stored.entries;
        } catch { /* keep in-memory entries if storage is unavailable */ }
        let entries = currentEntries.filter((entry) => entry.playerKey !== playerKey);
        const previousBest = currentEntries.find((entry) => entry.playerKey === playerKey);
        if (!previousBest || Number(hud.score || 0) > Number(previousBest.score || 0)) entries.push({ playerKey, name, score: Number(hud.score || 0), updatedAt: new Date().toISOString() });
        else entries.push(previousBest);
        entries.sort((a, b) => Number(b.score) - Number(a.score) || String(a.name).localeCompare(String(b.name)));
        entries = entries.slice(0, 3);
        try { window.localStorage.setItem(WEEKLY_LEADERBOARD_KEY, JSON.stringify({ weekKey: currentWeek, entries })); } catch { /* browser storage is optional */ }
        return entries;
      });
      setMessage('Local arena preview complete. No payment was taken.');
    }
  }, [timeLeft, screen, roundMode, resetToken, playerName, hud.score, activeChainMatchId]);


  useEffect(() => {
    if (screen !== 'lobby' || !lobbyCountdownActive || activeChainMatchId) return undefined;
    const timeout = window.setTimeout(() => setLobbySeconds((current) => Math.max(0, current - 1)), 1000);
    return () => window.clearTimeout(timeout);
  }, [screen, lobbyCountdownActive, lobbySeconds, activeChainMatchId]);

  const updateStats = useCallback((next) => setHud(next), []);
  const updateMessage = useCallback((next) => setMessage(next), []);

  const resetInputs = useCallback(() => {
    touchInputRef.current = { active: false, x: 0, z: 0 };
    mouseInputRef.current = { active: false, x: 0, y: 0 };
    setJoystick({ x: 0, y: 0 });
    draggingRef.current = false;
  }, []);

  const beginPracticeRound = useCallback((seconds = ROUND_SECONDS, resumed = false) => {
    const allowedSeconds = Math.max(1, Math.min(ROUND_SECONDS, Math.ceil(Number(seconds) || ROUND_SECONDS)));
    setRoundMode('practice');
    setLobbyCountdownActive(false);
    setResetToken((value) => value + 1);
    setTimeLeft(allowedSeconds);
    setSpeedBoostActive(false);
    setHud({ radius: START_RADIUS, score: 0, swallowed: 0, bots: PRACTICE_BOT_DEFS.map((bot) => ({ ...bot, score: 0, radius: START_RADIUS, swallowed: 0 })) });
    setMessage(resumed
      ? `Resumed your already-paid practice session. ${allowedSeconds} seconds remain; no additional ASE was charged.`
      : `Practice entry paid: ${PRACTICE_ENTRY_ASE} ASE. Your high score is saved on this device.`);
    setPlaying(true);
    setShopOpen(false);
    setInfoPanel('');
    setScreen('game');
    resetInputs();
  }, [resetInputs]);

  const resolveJoinedMatchId = useCallback(async (receipt, preferredId = '') => {
    const candidates = [];
    const addCandidate = (value) => { const id = String(value ?? '').trim(); if (/^[1-9][0-9]*$/.test(id) && !candidates.includes(id)) candidates.push(id); };
    addCandidate(preferredId);
    addCandidate(receipt?.returnValue);
    addCandidate(receipt?.result?.returnValue);
    const events = [...(Array.isArray(receipt?.events) ? receipt.events : []), ...(Array.isArray(receipt?.logs) ? receipt.logs : []), ...(Array.isArray(receipt?.result?.events) ? receipt.result.events : [])];
    for (const event of events) {
      const label = String(event?.name || event?.event || event?.type || '');
      if (/LobbyOpened|PlayerJoined/i.test(label)) addCandidate((event?.args || event?.data || event?.payload || {}).matchId);
    }
    const isMine = (match) => Boolean(match && Array.isArray(match.players) && liveWalletAddress && match.players.some((player) => sameAddress(player, liveWalletAddress)));
    for (const id of candidates) {
      try { const match = await readChain('getMatchResult', [id]); if (isMine(match)) return { id, match }; } catch { /* try another source */ }
    }
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        const open = await readChain('getOpenLobby');
        if (isMine(open)) return { id: String(open.id), match: await readChain('getMatchResult', [String(open.id)]) };
      } catch { /* open lobby may have closed between reads */ }
      try {
        const latest = String(await readChain('getLatestMatchId') || '0');
        if (/^[1-9][0-9]*$/.test(latest)) {
          const match = await readChain('getMatchResult', [latest]);
          if (isMine(match)) return { id: latest, match };
        }
      } catch { /* node may be a block behind */ }
      await new Promise((resolve) => window.setTimeout(resolve, 900));
    }
    throw new Error('Your arena entry is still updating. Please wait a moment before trying again; no second entry will be sent.');
  }, [liveWalletAddress, readChain]);

  const startChainMatchGame = useCallback((match) => {
    const id = String(match?.id || activeChainMatchId || '');
    if (!id || chainRoundStartedRef.current === id) return;
    chainRoundStartedRef.current = id;
    setActiveChainMatchId(id);
    setChainMatch(match);
    setRoundMode('lobby-chain');
    setLobbyCountdownActive(false);
    setResetToken((value) => value + 1);
    const remaining = Math.max(0, Math.ceil(Number(match?.endsAt || 0) - Date.now() / 1000));
    setTimeLeft(remaining);
    setSpeedBoostActive(false);
    let savedProgress = { score: 0, swallowed: 0, radius: START_RADIUS };
    try {
      const raw = JSON.parse(window.localStorage.getItem(`${MATCH_SCORE_STORAGE_PREFIX}${id}:${String(liveWalletAddress).toLowerCase()}`) || 'null');
      if (raw && String(raw.matchId) === id) savedProgress = { score: Math.max(0, Number(raw.score) || 0), swallowed: Math.max(0, Number(raw.swallowed) || 0), radius: Math.max(START_RADIUS, Number(raw.radius) || START_RADIUS) };
    } catch { /* score recovery is best-effort */ }
    setHud({ ...savedProgress, bots: [] });
    setScoreSubmitStatus(remaining > 0 ? 'playing' : 'needs-submit');
    setClaimStatus('idle');
    setMessage(`Match #${id} started. Play Cartoon Town for the remaining ${formatTime(remaining)}.`);
    setPlaying(remaining > 0);
    setShopOpen(false);
    setInfoPanel('');
    setScreen('game');
    resetInputs();
  }, [activeChainMatchId, resetInputs, liveWalletAddress]);

  const refreshCurrentChainMatch = useCallback(async (matchId = activeChainMatchId) => {
    if (!matchId) return null;
    const match = await readChain('getMatchResult', [String(matchId)]);
    setChainMatch(match);
    const phase = String(match?.phase || match?.status || '');
    if (phase === 'lobby') setLobbySeconds(Math.max(0, Math.ceil(Number(match.lobbyEndsAt || 0) - Date.now() / 1000)));
    return match;
  }, [activeChainMatchId, readChain]);


  const refreshArenaRooms = useCallback(async () => {
    if (!contractConfigured || arenaRoomsRefreshBusyRef.current) return;
    arenaRoomsRefreshBusyRef.current = true;
    setArenaRoomsStatus((current) => current === 'ready' ? 'ready' : 'checking');
    try {
      // V12 exposes one shared open lobby. Read it directly instead of scanning old match IDs.
      const openLobby = await readChain('getOpenLobby');
      if (openLobby && typeof openLobby === 'object' && openLobby.id
        && String(openLobby.phase || openLobby.status || 'lobby').toLowerCase() === 'lobby') {
        setArenaRooms([{
          id: String(openLobby.id),
          phase: 'lobby',
          players: Array.isArray(openLobby.players) ? openLobby.players : [],
          minPlayers: Math.max(1, Number(openLobby.minP || MIN_LOBBY_PLAYERS)),
          lobbyEndsAt: Number(openLobby.lobbyEndsAt || 0),
          endsAt: Number(openLobby.endsAt || 0),
          isOpenLobby: true,
        }]);
      } else setArenaRooms([]);
      setArenaRoomsStatus('ready');
    } catch (error) {
      console.warn('Could not refresh Wormhole City open lobby:', error);
      setArenaRoomsStatus('error');
    } finally {
      arenaRoomsRefreshBusyRef.current = false;
    }
  }, [contractConfigured, readChain]);

  const sendArenaProfile = useCallback(() => {
    const socket = liveSocketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify({
        type: 'profile',
        name: String(playerName.trim() || 'Player').slice(0, 18),
        color: customization.color,
      }));
    } catch { /* reconnect lifecycle handles transient failures */ }
  }, [playerName, customization.color]);

  const sendArenaState = useCallback((state) => {
    const socket = liveSocketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify({ type: 'state', ...state, name: String(playerName.trim() || 'Player').slice(0, 18) }));
    } catch { /* reconnect lifecycle handles transient failures */ }
  }, [playerName]);

  const sendArenaSwallow = useCallback((itemId) => {
    const socket = liveSocketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    try { socket.send(JSON.stringify({ type: 'swallow', itemId: String(itemId) })); } catch { /* best-effort relay */ }
  }, []);

  useEffect(() => {
    const shouldConnect = Boolean(
      WORMHOLE_REALTIME_URL && realtimeTargetMatchId && walletConnected && liveWalletAddress
      && realtimeScreenActive
    );
    if (!shouldConnect) {
      if (liveSocketRef.current) {
        try { liveSocketRef.current.close(1000, 'No active preview room'); } catch { /* already closed */ }
        liveSocketRef.current = null;
      }
      livePlayersRef.current = {};
      remoteSwallowEventsRef.current = [];
      localSwallowAcksRef.current = [];
      setLiveCompetitors([]);
      setRealtimeStatus(WORMHOLE_REALTIME_URL ? 'waiting' : 'not-configured');
      return undefined;
    }

    let cancelled = false;
    let reconnectTimer = null;
    let profileHeartbeat = null;
    let socket;
    try {
      const endpoint = new URL(WORMHOLE_REALTIME_URL);
      if (endpoint.protocol === 'https:') endpoint.protocol = 'wss:';
      if (endpoint.protocol === 'http:') endpoint.protocol = 'ws:';
      if (!['wss:', 'ws:'].includes(endpoint.protocol)) throw new Error('Use a ws:// or wss:// realtime URL.');
      endpoint.searchParams.set('matchId', String(realtimeTargetMatchId));
      endpoint.searchParams.set('wallet', String(liveWalletAddress));
      socket = new WebSocket(endpoint.toString());
    } catch (error) {
      setRealtimeStatus('error');
      setChainError(`Invalid Wormhole real-time URL: ${String(error?.message || error)}`);
      return undefined;
    }

    liveSocketRef.current = socket;
    setRealtimeStatus('connecting');
    const publishPlayers = () => setLiveCompetitors(Object.values(livePlayersRef.current));
    const sendProfile = () => {
      if (socket.readyState !== WebSocket.OPEN) return;
      try {
        socket.send(JSON.stringify({
          type: 'profile',
          name: String(playerName.trim() || 'Player').slice(0, 18),
          color: customization.color,
        }));
      } catch { /* socket may be closing */ }
    };

    socket.onopen = () => {
      if (cancelled) return;
      setRealtimeStatus('connected');
      sendProfile();
      profileHeartbeat = window.setInterval(sendProfile, 5000);
    };

    socket.onmessage = (event) => {
      if (cancelled) return;
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.type === 'snapshot') {
        const map = {};
        for (const player of Array.isArray(message.players) ? message.players : []) {
          if (!player?.wallet || sameAddress(player.wallet, liveWalletAddress)) continue;
          map[String(player.wallet).toLowerCase()] = {
            ...player,
            _receivedAt: performance.now(),
            _velocityX: 0,
            _velocityZ: 0,
          };
        }
        livePlayersRef.current = map;
        for (const itemId of Array.isArray(message.swallowedItemIds) ? message.swallowedItemIds : []) {
          remoteSwallowEventsRef.current.push({ itemId: String(itemId), wallet: '', silent: true });
        }
        publishPlayers();
      } else if ((message.type === 'profile' || message.type === 'state') && message.player?.wallet) {
        const wallet = String(message.player.wallet).toLowerCase();
        if (wallet !== String(liveWalletAddress).toLowerCase()) {
          const previous = livePlayersRef.current[wallet];
          const hadPosition = Number.isFinite(Number(previous?.x)) && Number.isFinite(Number(previous?.z));
          const hasPosition = Number.isFinite(Number(message.player.x)) && Number.isFinite(Number(message.player.z));
          const receivedAt = performance.now();
          let velocityX = Number(previous?._velocityX || 0);
          let velocityZ = Number(previous?._velocityZ || 0);
          if (hasPosition) {
            const elapsed = (receivedAt - Number(previous?._receivedAt || 0)) / 1000;
            const deltaX = hadPosition ? Number(message.player.x) - Number(previous.x) : 0;
            const deltaZ = hadPosition ? Number(message.player.z) - Number(previous.z) : 0;
            const distance = Math.hypot(deltaX, deltaZ);
            if (elapsed >= 0.025 && elapsed <= 0.35 && distance <= 8) {
              velocityX = THREE.MathUtils.clamp(deltaX / elapsed, -14, 14);
              velocityZ = THREE.MathUtils.clamp(deltaZ / elapsed, -14, 14);
            } else if (distance > 8 || elapsed > 0.35) {
              velocityX = 0;
              velocityZ = 0;
            }
          }
          livePlayersRef.current[wallet] = {
            ...previous,
            ...message.player,
            ...(hasPosition ? { _receivedAt: receivedAt, _velocityX: velocityX, _velocityZ: velocityZ } : {}),
          };
          if (!previous || previous.name !== message.player.name || (!hadPosition && hasPosition) || message.type === 'profile') publishPlayers();
        }
      } else if (message.type === 'presence' && message.action === 'left' && message.wallet) {
        delete livePlayersRef.current[String(message.wallet).toLowerCase()];
        publishPlayers();
      } else if (message.type === 'swallow' && message.wallet && !sameAddress(message.wallet, liveWalletAddress)) {
        remoteSwallowEventsRef.current.push({ itemId: String(message.itemId), wallet: String(message.wallet).toLowerCase() });
      } else if (message.type === 'swallow_result') {
        localSwallowAcksRef.current.push({ itemId: String(message.itemId), accepted: message.accepted === true });
      }
    };

    socket.onerror = () => { if (!cancelled) setRealtimeStatus('error'); };
    socket.onclose = () => {
      if (profileHeartbeat !== null) window.clearInterval(profileHeartbeat);
      if (!cancelled) {
        setRealtimeStatus('disconnected');
        reconnectTimer = window.setTimeout(() => setRealtimeReconnectTick((tick) => tick + 1), 2000);
      }
      if (liveSocketRef.current === socket) liveSocketRef.current = null;
    };
    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (profileHeartbeat !== null) window.clearInterval(profileHeartbeat);
      try { socket.close(1000, 'Room or screen changed'); } catch { /* already closed */ }
      if (liveSocketRef.current === socket) liveSocketRef.current = null;
    };
  }, [realtimeScreenActive, realtimeTargetMatchId, walletConnected, liveWalletAddress, realtimeReconnectTick, playerName, customization.color]);

  useEffect(() => {
    if (realtimeStatus === 'connected') sendArenaProfile();
  }, [sendArenaProfile, realtimeStatus]);

  useEffect(() => {
    if (screen !== 'menu' || !contractConfigured) return undefined;
    void refreshArenaRooms();
    const timer = window.setInterval(() => { void refreshArenaRooms(); }, 5000);
    return () => window.clearInterval(timer);
  }, [screen, contractConfigured, refreshArenaRooms]);

  useEffect(() => {
    if (screen !== 'menu') return undefined;
    const tick = () => setRoomClockNowMs(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [screen]);

  const startPractice = useCallback(async () => {
    // A saved payment must never block a manual retry. We first read the on-chain credit
    // and only send startPractice when that credit is confirmed.
    if (currentMatchNeedsResolution) {
      const text = 'Finish your current match or claim any available prize/refund before starting another paid session.';
      setChainError(text); setMessage(text); return;
    }
    if (!chainReady) {
      const text = chainStatus === 'missing-address'
        ? 'Wormhole City is not available right now. Please try again later.'
        : chainStatus === 'policy-mismatch'
          ? 'Game settings are being updated. No payment was taken.'
          : chainStatus === 'paused' ? 'The game is temporarily paused. No payment was taken.' : 'Preparing your game. No payment was taken.';
      setChainError(text); setMessage(text); return;
    }
    if (!walletConnected || !liveWalletAddress) {
      practiceStartRequestedRef.current = true;
      openConnect();
      setMessage('Connect your wallet to continue. Your practice entry will be requested next.');
      return;
    }

    const recoveryVersion = Number(chainPolicy?.practiceRecoveryVersion || 0);
    try {
      // v8 keeps paid practice as a recoverable credit. Read it first; never charge while its state is unknown.
      let practice = chainPractice;
      const mustUseCreditFlow = recoveryVersion >= 1 || Boolean(pendingPracticePayment);
      if (mustUseCreditFlow) {
        // Refresh on-chain state before any payment decision. A saved pending payment
        // forces the credit-safe path even on older policy versions.
        practice = await readChain('getPractice', [liveWalletAddress]);
        setChainPractice(practice);
      }
      if (practice?.active === true && Number(practice.remainingSeconds) > 0) {
        beginPracticeRound(Number(practice.remainingSeconds), true);
        return;
      }

      if (mustUseCreditFlow) {
        const credits = Number(practice?.availableCredits ?? practice?.credits ?? 0);
        if (credits <= 0) {
          // A pending transaction may still be indexing. Never issue another payment
          // until its credit can be checked on-chain.
          if (pendingPracticePayment) {
            setMessage('Still checking your previous practice payment. No new payment will be sent. Try Resume Practice again shortly.');
            return;
          }
          setMessage(`Approve the ${chainPolicy.practiceFeeASE} ASE practice payment in your wallet…`);
          await sendChainTransaction('payPractice', [], String(chainPolicy.practiceFeeWei || toWei(PRACTICE_ENTRY_ASE)));
          // A successful receipt proves the payment made a credit. Keep that fact in local UI state
          // so a second free start transaction can be retried without another payment if RPC reads blip.
          const nextCredits = Math.max(1, Number(practice?.availableCredits ?? practice?.credits ?? 0) + 1);
          practice = { ...(practice || {}), availableCredits: nextCredits, credits: nextCredits, active: false, remainingSeconds: '0' };
          setChainPractice(practice);
        }

        setMessage('Your paid practice credit is ready. Approve the zero-ASE session start in your wallet…');
        const startedAt = Date.now();
        await sendChainTransaction('startPractice', [], '0');
        let remaining = Math.max(1, ROUND_SECONDS - Math.ceil((Date.now() - startedAt) / 1000));
        try {
          const livePractice = await readChain('getPractice', [liveWalletAddress]);
          setChainPractice(livePractice);
          if (livePractice?.active && Number(livePractice.remainingSeconds) > 0) remaining = Math.max(1, Number(livePractice.remainingSeconds));
        } catch {
          // Receipt confirmed; an optional profile read must not prevent the paid session from opening.
        }
        beginPracticeRound(remaining, false);
        void refreshChainProfile();
        return;
      }

      // Backwards-compatible path for the already-deployed v7 contract.
      setMessage(`Approve the ${chainPolicy.practiceFeeASE} ASE practice entry in your wallet…`);
      await sendChainTransaction('payPractice', [], String(chainPolicy.practiceFeeWei || toWei(PRACTICE_ENTRY_ASE)));
      beginPracticeRound();
      void refreshChainProfile();
    } catch (error) {
      setPlaying(false);
      const txHash = String(error?.txHash || pendingPracticePayment?.txHash || '');
      if (txHash) {
        setChainError('');
        setMessage('Payment submitted. Checking confirmation and preparing Cartoon Town… Keep this page open; no second 5 ASE payment will be sent.');
      } else {
        setMessage(playerFacingError(error));
      }
    }
  }, [pendingPracticePayment, currentMatchNeedsResolution, chainReady, chainStatus, chainPolicy, walletConnected, liveWalletAddress, openConnect, chainPractice, readChain, sendChainTransaction, beginPracticeRound, refreshChainProfile]);

  useEffect(() => {
    if (!practiceStartRequestedRef.current) return;
    if (!walletConnected || !liveWalletAddress || !chainReady || chainBusy || pendingPracticePayment) return;
    practiceStartRequestedRef.current = false;
    void startPractice();
  }, [walletConnected, liveWalletAddress, chainReady, chainBusy, pendingPracticePayment, startPractice]);

  const recoverPaidPractice = useCallback(async () => {
    const pending = pendingPracticePayment;
    if (!pending?.txHash) {
      setChainError('');
      return;
    }
    if (!walletConnected || !liveWalletAddress || !sameAddress(pending.address, liveWalletAddress)) {
      setChainError('');
      openConnect();
      setMessage('Reconnect the wallet used for this practice entry. No new payment is needed.');
      return;
    }
    if (pending.contractAddress && !sameAddress(pending.contractAddress, contractAddress)) {
      setChainError('');
      setMessage('This practice entry belongs to a different game session. Reconnect the wallet used to start it.');
      return;
    }

    setChainBusy(true);
    setChainError('');
    setMessage('Checking your practice entry… Cartoon Town will start automatically when it is ready.');
    try {
      const recoveryVersion = Number(chainPolicy?.practiceRecoveryVersion || 0);
      let practice = null;
      let initialPracticeReadSucceeded = false;
      try {
        practice = await readChain('getPractice', [liveWalletAddress]);
        initialPracticeReadSucceeded = true;
        setChainPractice(practice);
      } catch { /* keep the saved transaction and verify its receipt below */ }

      if (practice?.active === true && Number(practice.remainingSeconds) > 0) {
        clearPendingPracticePayment();
        setPendingPracticePayment(null);
        const remaining = Math.max(1, Math.ceil(Number(practice.remainingSeconds)));
        beginPracticeRound(remaining, true);
        void refreshChainProfile();
        setMessage('Your practice session is ready. Have fun!');
        return;
      }

      // Existing paid credits can be consumed without charging another 5 ASE. If the saved
      // transaction is itself a session-start, verify it first so we never create a duplicate.
      const credits = Number(practice?.availableCredits ?? practice?.credits ?? 0);
      if (credits > 0 && pending.method !== 'startPractice') {
        setMessage('Your 5 ASE practice credit is confirmed. Select RESUME PRACTICE to approve the session start. No further payment is needed.');
        return;
      }

      // A timeout or network error is not proof of failure. Keep the transaction saved and retry.
      let receipt;
      try {
        receipt = await waitForReceipt(pending.txHash, 45000);
      } catch {
        setChainError('');
        setMessage('Payment submitted. Still waiting for confirmation… keep this page open. No new payment is needed.');
        return;
      }
      if (!receipt) {
        setChainError('');
        setMessage('Payment submitted. Still waiting for confirmation… keep this page open. No new payment is needed.');
        return;
      }
      if (receipt.success === false) {
        clearPendingPracticePayment();
        setPendingPracticePayment(null);
        setChainError('');
        setMessage('The practice entry was not completed. You can try again when ready.');
        return;
      }
      if (receipt.success !== true) {
        setChainError('');
        setMessage('Still checking your practice entry… no new payment is needed.');
        return;
      }

      // Receipt is confirmed. Poll the wallet's practice state briefly because the read index
      // can lag behind the transaction receipt.
      let confirmedPractice = null;
      let confirmedReadSucceeded = false;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        try {
          confirmedPractice = await readChain('getPractice', [liveWalletAddress]);
          confirmedReadSucceeded = true;
          setChainPractice(confirmedPractice);
          if ((confirmedPractice?.active === true && Number(confirmedPractice.remainingSeconds) > 0) ||
              Number(confirmedPractice?.availableCredits ?? confirmedPractice?.credits ?? 0) > 0) break;
        } catch {
          confirmedReadSucceeded = false;
        }
        if (attempt < 5) await new Promise((resolve) => setTimeout(resolve, 1000));
      }

      if (confirmedPractice?.active === true && Number(confirmedPractice.remainingSeconds) > 0) {
        clearPendingPracticePayment();
        setPendingPracticePayment(null);
        const remaining = Math.max(1, Math.ceil(Number(confirmedPractice.remainingSeconds)));
        beginPracticeRound(remaining, true);
        void refreshChainProfile();
        setMessage('Your practice session is ready. Have fun!');
        return;
      }

      const confirmedCredits = Number(confirmedPractice?.availableCredits ?? confirmedPractice?.credits ?? 0);
      if (confirmedReadSucceeded && confirmedCredits > 0) {
        setMessage('Your 5 ASE practice credit is confirmed. Select RESUME PRACTICE to approve the session start. No further payment is needed.');
        return;
      }

      if (recoveryVersion >= 1 && pending.method === 'payPractice') {
        // Do not unlock the payment button until the newly purchased credit becomes visible.
        setMessage('Payment confirmed. Syncing your practice entry… Cartoon Town will start automatically.');
        return;
      }
      if (recoveryVersion >= 1 && pending.method === 'startPractice') {
        if (!confirmedReadSucceeded) {
          setMessage('Your entry is confirmed. Syncing your practice session… no new payment is needed.');
          return;
        }
        clearPendingPracticePayment();
        setPendingPracticePayment(null);
        void refreshChainProfile();
        setMessage('That practice session has ended. No additional payment was taken to close it. Start another round when ready.');
        return;
      }

      // Compatibility with older V7 sessions that have no credit/session state view.
      if (!initialPracticeReadSucceeded || recoveryVersion < 1) {
        clearPendingPracticePayment();
        setPendingPracticePayment(null);
        beginPracticeRound();
        void refreshChainProfile();
        setMessage('Your practice entry is confirmed. Cartoon Town is ready!');
        return;
      }

      setMessage('Still syncing your practice entry… no new payment is needed.');
    } catch (error) {
      console.warn('Wormhole City practice recovery will retry:', error);
      setChainError('');
      setMessage('Still checking your practice entry. Keep this page open; Cartoon Town will resume automatically when confirmation is available. No new payment is needed.');
    } finally {
      setChainBusy(false);
    }
  }, [pendingPracticePayment, walletConnected, liveWalletAddress, contractAddress, openConnect, waitForReceipt, chainPolicy, readChain, sendChainTransaction, beginPracticeRound, refreshChainProfile]);

  // Automatically reconcile a saved session once the same wallet and deployed contract are ready.
  // This removes the stuck manual-confirmation loop without sending another payment.
  useEffect(() => {
    const pending = pendingPracticePayment;
    if (!pending?.txHash) {
      autoPracticeRecoveryRef.current = '';
      return;
    }
    // Continue reconciling any already-paid practice transaction safely, including older pending entries.
    if (!walletConnected || !liveWalletAddress || !chainContractReady || chainBusy) return;
    if (!sameAddress(pending.address, liveWalletAddress)) return;
    if (pending.contractAddress && !sameAddress(pending.contractAddress, contractAddress)) return;
    const attemptKey = `${pending.txHash}:${String(liveWalletAddress).toLowerCase()}`;
    if (autoPracticeRecoveryRef.current === attemptKey) {
      // If the first receipt/state read was temporarily unavailable, retry every few seconds.
      const retryTimer = window.setTimeout(() => {
        if (autoPracticeRecoveryRef.current === attemptKey) autoPracticeRecoveryRef.current = '';
        setPracticeRecoveryTick((tick) => tick + 1);
      }, 5000);
      return () => window.clearTimeout(retryTimer);
    }
    autoPracticeRecoveryRef.current = attemptKey;
    const timer = window.setTimeout(() => { void recoverPaidPractice(); }, 250);
    return () => window.clearTimeout(timer);
  }, [pendingPracticePayment, walletConnected, liveWalletAddress, chainContractReady, chainBusy, contractAddress, recoverPaidPractice, practiceRecoveryTick]);

  const joinLobby = useCallback(async () => {
    if (LOBBY_MAINTENANCE) {
      const text = 'The arena lobby is on maintenance while V12 is being prepared. No payment can be made right now.';
      setChainError(''); setMessage(text); return;
    }
    if (pendingPracticePayment) {
      setChainError('');
      setMessage('Your practice payment is still being confirmed. Please wait before joining another mode. No new payment is needed.');
      return;
    }
    if (currentMatchNeedsResolution) {
      const text = 'Resolve your current paid match first. The frontend will not start a second entry while this match or an unclaimed prize/refund is outstanding.';
      setChainError(text); setMessage(text); return;
    }
    if (!chainReady) {
      const text = chainStatus === 'missing-address'
        ? 'Wormhole City is not available right now. Please try again later.'
        : chainStatus === 'policy-mismatch'
          ? 'Game settings are being updated. No payment was taken.'
          : chainStatus === 'paused' ? 'The game is temporarily paused. No payment was taken.' : 'Preparing your game. No payment was taken.';
      setChainError(text); setMessage(text); return;
    }
    if (!walletConnected) { openConnect(); setMessage('Connect your wallet and press Join Lobby again.'); return; }
    setMessage(`Approve ${chainPolicy.entryFeeASE} ASE to join the shared lobby…`);
    try {
      const openLobbyBeforeEntry = await readChain('getOpenLobby').catch(() => null);
      let anticipatedMatchId = String(openLobbyBeforeEntry?.id || '');
      if (!/^[1-9][0-9]*$/.test(anticipatedMatchId)) {
        const latestBeforeEntry = Number(await readChain('getLatestMatchId').catch(() => 0)) || 0;
        anticipatedMatchId = String(Math.max(0, Math.trunc(latestBeforeEntry)) + 1);
      }
      const { receipt } = await sendChainTransaction('joinMatch', [], String(chainPolicy.entryFeeWei || toWei(LOBBY_ENTRY_ASE)));
      const resolved = await resolveJoinedMatchId(receipt, anticipatedMatchId);
      const id = String(resolved.id);
      const match = resolved.match;
      setActiveChainMatchId(id);
      setChainMatch(match);
      setRoundMode('lobby-chain');
      setPlaying(false);
      setTimeLeft(Math.max(0, Math.ceil(Number(match?.endsAt || 0) - Date.now() / 1000)));
      setLobbySeconds(Math.max(0, Math.ceil(Number(match?.lobbyEndsAt || 0) - Date.now() / 1000)));
      setLobbyCountdownActive(String(match?.phase || match?.status) === 'lobby');
      setLobbyStatus(`Joined arena #${id}: ${(match?.players || []).length}/${Number(match?.minP || MIN_LOBBY_PLAYERS)} players. Waiting for the shared countdown.`);
      setClaimStatus('idle');
      setScoreSubmitStatus('idle');
      setChainError('');
      try { window.localStorage.setItem(walletMatchStorageKey, id); } catch { /* localStorage can be disabled */ }
      setShopOpen(false); setInfoPanel(''); setScreen('lobby'); resetInputs();
      setMessage(`Entry confirmed for match #${id}. Waiting for the shared countdown.`);
      await refreshChainProfile();
    } catch (error) {
      setMessage('Your lobby entry is still updating. Please wait a moment before trying again.');
    }
  }, [currentMatchNeedsResolution, chainReady, chainStatus, chainPolicy, walletConnected, openConnect, sendChainTransaction, resolveJoinedMatchId, walletMatchStorageKey, resetInputs, refreshChainProfile, pendingPracticePayment, readChain]);

  const submitOnchainScore = useCallback(async () => {
    const id = String(activeChainMatchId || '');
    if (!id || !chainContractReady) { setScoreSubmitStatus('failed'); setChainError('No active match is available for this score yet.'); return; }
    if (!walletConnected) { openConnect(); setScoreSubmitStatus('failed'); setMessage('Connect the wallet that entered this match, then submit the score again.'); return; }
    if (scoreSubmitStatus === 'submitting' || scoreSubmitStatus === 'submitted' || walletHasSubmittedScore) { if (walletHasSubmittedScore) setScoreSubmitStatus('submitted'); return; }
    setScoreSubmitStatus('submitting');
    setChainError('');
    try {
      // v7 is explicitly claimed-score/testnet mode: proof is accepted but not validated by this contract.
      await sendChainTransaction('submitScore', [id, String(Math.max(0, Math.min(1000000, Math.trunc(Number(hud.score) || 0)))), String(playerName.trim() || 'Player').slice(0, 18)], '0');
      setScoreSubmitStatus('submitted');
      setMessage(`Score ${Math.max(0, Math.trunc(Number(hud.score) || 0)).toLocaleString()} submitted for match #${id}. Waiting for the result.`);
      try { window.localStorage.removeItem(`${MATCH_SCORE_STORAGE_PREFIX}${id}:${String(liveWalletAddress).toLowerCase()}`); } catch { /* storage is optional */ }
      await refreshChainProfile();
      await refreshOnchainLeaderboard();
      await refreshCurrentChainMatch(id);
    } catch (error) {
      setScoreSubmitStatus('failed');
      setMessage('Your score update is still pending. Please wait a moment before trying again.');
    }
  }, [activeChainMatchId, chainContractReady, walletConnected, openConnect, scoreSubmitStatus, walletHasSubmittedScore, hud.score, sendChainTransaction, liveWalletAddress, refreshChainProfile, refreshOnchainLeaderboard, refreshCurrentChainMatch]);
  submitOnchainScoreRef.current = submitOnchainScore;

  const claimOnchainPrize = useCallback(async () => {
    const id = String(activeChainMatchId || '');
    if (!id || !chainMatch || !isChainParticipant) { setChainError('This wallet is not listed as a player in the active match.'); return; }
    if (!chainContractReady) { setChainError('The game is still preparing. Please try again in a moment.'); return; }
    const refundMode = String(chainMatch.phase || chainMatch.status) === 'refunding';
    if (refundMode && ownPayoutWei <= 0n) { setClaimStatus('claimed'); setMessage('No refund is outstanding for this wallet.'); return; }
    if (!refundMode && (!isChainWinner || ownPayoutWei <= 0n)) { setChainError('Only the recorded winner can claim a prize from this match.'); return; }
    if (!walletConnected) { openConnect(); setMessage('Connect the same wallet that entered the match before claiming.'); return; }
    setClaimStatus('claiming');
    setChainError('');
    try {
      const { receipt } = await sendChainTransaction('claimPrize', [id], '0');
      setClaimStatus('claimed');
      // Once a refund is confirmed, forget the saved match so it cannot be restored
      // as an outstanding refund after navigation or a page refresh.
      if (refundMode) {
        try { window.localStorage.removeItem(walletMatchStorageKey); } catch { /* storage is optional */ }
        try { window.localStorage.removeItem(`${MATCH_SCORE_STORAGE_PREFIX}${id}:${String(liveWalletAddress).toLowerCase()}`); } catch { /* score save is optional */ }
      }
      const paid = receipt?.returnValue ?? receipt?.result?.returnValue;
      setMessage(refundMode ? `Refund claim transaction confirmed for match #${id}${paid ? ` · ${paid} ASE returned` : ''}.` : `Prize claim transaction confirmed for match #${id}${paid ? ` · ${paid} ASE paid` : ''}.`);
      await refreshCurrentChainMatch(id);
      await refreshChainProfile();
      await refreshOnchainLeaderboard();
    } catch (error) {
      setClaimStatus('failed');
      setMessage(`Claim failed or is not ready yet. ${String(error?.message || error)}`);
    }
  }, [activeChainMatchId, chainMatch, isChainParticipant, ownPayoutWei, isChainWinner, walletConnected, openConnect, sendChainTransaction, refreshCurrentChainMatch, refreshChainProfile, refreshOnchainLeaderboard, chainContractReady, walletMatchStorageKey, liveWalletAddress]);

  const resumeActiveChainMatch = () => {
    clearMatchDismissal(activeChainMatchId);
    const phase = String(chainMatch?.phase || chainMatch?.status || '');
    if (phase === 'lobby' || phase === 'refunding') {
      setRoundMode('lobby-chain');
      setPlaying(false);
      setScreen('lobby');
      return;
    }
    if (phase === 'playing') {
      // Rebuild the local view using the most recently saved score; the contract's end time stays authoritative.
      chainRoundStartedRef.current = '';
      startChainMatchGame(chainMatch);
      return;
    }
    if (phase === 'submitting') {
      let savedProgress = { score: 0, swallowed: 0, radius: START_RADIUS };
      try {
        const raw = JSON.parse(window.localStorage.getItem(`${MATCH_SCORE_STORAGE_PREFIX}${activeChainMatchId}:${String(liveWalletAddress).toLowerCase()}`) || 'null');
        if (raw && String(raw.matchId) === String(activeChainMatchId)) savedProgress = { score: Math.max(0, Number(raw.score) || 0), swallowed: Math.max(0, Number(raw.swallowed) || 0), radius: Math.max(START_RADIUS, Number(raw.radius) || START_RADIUS) };
      } catch { /* stored score is optional */ }
      setHud({ ...savedProgress, bots: [] });
      setRoundMode('lobby-chain'); setPlaying(false); setTimeLeft(0);
      setScoreSubmitStatus(walletHasSubmittedScore ? 'submitted' : 'needs-submit');
      recordedRoundRef.current = `${resetToken}:lobby-chain`;
      setScreen('game');
      return;
    }
    if (phase === 'settled') {
      setRoundMode('lobby-chain'); setPlaying(false); setTimeLeft(0); setScreen('game');
    }
  };

  const beginLocalPreviewOnly = useCallback(() => {
    setRoundMode('lobby-preview');
    setLobbyCountdownActive(false);
    setResetToken((value) => value + 1);
    setTimeLeft(ROUND_SECONDS);
    setSpeedBoostActive(false);
    setHud({ radius: START_RADIUS, score: 0, swallowed: 0, bots: [] });
    setMessage('Local arena preview only. No payment was taken.');
    setPlaying(true);
    setShopOpen(false); setInfoPanel(''); setScreen('game'); resetInputs();
  }, [resetInputs]);


  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (cancelled) return;
      if (!contractConfigured) { setChainStatus('missing-address'); return; }
      await refreshChainProfile();
    };
    void load();
    const timer = window.setInterval(load, 30000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [contractConfigured, refreshChainProfile]);

  useEffect(() => {
    if (!chainContractReady || screen !== 'menu') return undefined;
    void refreshOnchainLeaderboard();
    const timer = window.setInterval(() => { void refreshOnchainLeaderboard(); }, 30000);
    return () => window.clearInterval(timer);
  }, [chainContractReady, screen, refreshOnchainLeaderboard]);

  useEffect(() => {
    if (!chainContractReady || !walletConnected || !liveWalletAddress) return undefined;
    let cancelled = false;
    const restore = async () => {
      let storedId = '';
      try { storedId = window.localStorage.getItem(walletMatchStorageKey) || ''; } catch { /* storage is optional */ }
      if (!storedId || !/^[1-9][0-9]*$/.test(storedId)) return;
      // The player deliberately chose Main Menu for this match in this tab/session.
      if (isMatchDismissed(storedId)) return;
      try {
        const match = await readChain('getMatchResult', [storedId]);
        if (cancelled || !Array.isArray(match?.players) || !match.players.some((address) => sameAddress(address, liveWalletAddress))) return;
        const phase = String(match.phase || match.status || '');
        setActiveChainMatchId(storedId);
        setChainMatch(match);
        setRoundMode('lobby-chain');
        if (phase === 'lobby') {
          setLobbySeconds(Math.max(0, Math.ceil(Number(match.lobbyEndsAt || 0) - Date.now() / 1000)));
          setLobbyCountdownActive(true);
          setLobbyStatus(`Resumed match #${storedId}: ${(match.players || []).length}/${Number(match.minP || MIN_LOBBY_PLAYERS)} players.`);
          setScreen('lobby');
        } else if (phase === 'playing') {
          startChainMatchGame(match);
        } else if (phase === 'submitting') {
          let savedScore = { score: 0, swallowed: 0, radius: START_RADIUS };
          try {
            const raw = JSON.parse(window.localStorage.getItem(`${MATCH_SCORE_STORAGE_PREFIX}${storedId}:${String(liveWalletAddress).toLowerCase()}`) || 'null');
            if (raw && String(raw.matchId) === storedId) savedScore = { ...savedScore, ...raw };
          } catch { /* score save is optional */ }
          setHud({ radius: Number(savedScore.radius) || START_RADIUS, score: Number(savedScore.score) || 0, swallowed: Number(savedScore.swallowed) || 0, bots: [] });
          const alreadySubmitted = Object.keys(match.runs || {}).some((address) => sameAddress(address, liveWalletAddress));
          setPlaying(false); setTimeLeft(0); setScoreSubmitStatus(alreadySubmitted ? 'submitted' : 'needs-submit'); setScreen('game');
          recordedRoundRef.current = `${resetToken}:lobby-chain`;
          setMessage('This match ended while you were away. Your saved score is ready to submit.');
        } else if (phase === 'settled') {
          const payout = await readChain('getPayout', [storedId, liveWalletAddress]).catch(() => '0');
          if (cancelled) return;
          const viewPayout = payoutWeiForAddress(match, liveWalletAddress);
          if (Number(payout) > 0 || viewPayout > 0n) {
            setPlaying(false); setTimeLeft(0); setScoreSubmitStatus('submitted'); setScreen('game');
            setClaimStatus('idle');
          } else { try { window.localStorage.removeItem(walletMatchStorageKey); } catch { /* storage is optional */ } }
        } else if (phase === 'refunding') {
          const payout = await readChain('getPayout', [storedId, liveWalletAddress]).catch(() => '0');
          if (cancelled) return;
          const viewPayout = payoutWeiForAddress(match, liveWalletAddress);
          if (Number(payout) > 0 || viewPayout > 0n) { setPlaying(false); setLobbyCountdownActive(false); setLobbyStatus(`Match #${storedId} did not meet the minimum. Claim your entry refund below.`); setScreen('lobby'); setClaimStatus('idle'); }
          else { try { window.localStorage.removeItem(walletMatchStorageKey); } catch { /* storage is optional */ } }
        }
      } catch (error) {
        if (cancelled) return;
        const text = String(error?.message || error);
        if (/not found|invalid matchId/i.test(text)) { try { window.localStorage.removeItem(walletMatchStorageKey); } catch { /* storage is optional */ } }
        else setChainError(`Could not resume saved match #${storedId}: ${text}`);
      }
    };
    void restore();
    return () => { cancelled = true; };
  }, [chainContractReady, walletConnected, liveWalletAddress, walletMatchStorageKey, readChain, startChainMatchGame, resetToken]);

  useEffect(() => {
    if (!chainContractReady || !walletConnected || !activeChainMatchId) return undefined;
    let cancelled = false;
    let running = false;
    const poll = async () => {
      if (cancelled || running) return;
      running = true;
      try {
        const match = await readChain('getMatchResult', [String(activeChainMatchId)]);
        if (cancelled || !match) return;
        setChainMatch(match);
        const phase = String(match.phase || match.status || '');
        const playerDismissedMatch = isMatchDismissed(activeChainMatchId);
        if (phase === 'lobby') {
          const seconds = Math.max(0, Math.ceil(Number(match.lobbyEndsAt || 0) - Date.now() / 1000));
          setLobbySeconds(seconds); setLobbyCountdownActive(seconds > 0);
          setLobbyStatus(`Match #${activeChainMatchId}: ${(match.players || []).length}/${Number(match.minP || MIN_LOBBY_PLAYERS)} players · shared countdown.`);
          if (!playerDismissedMatch && (screen !== 'game' || roundMode !== 'lobby-chain')) { setRoundMode('lobby-chain'); setScreen('lobby'); }
        } else if (phase === 'playing') {
          setLobbyCountdownActive(false);
          if (!playerDismissedMatch && chainRoundStartedRef.current !== String(activeChainMatchId)) startChainMatchGame(match);
          else if (!playerDismissedMatch && screen === 'game' && playing) setTimeLeft(Math.max(0, Math.ceil(Number(match.endsAt || 0) - Date.now() / 1000)));
        } else if (phase === 'submitting') {
          if (!playerDismissedMatch && (screen !== 'game' || playing)) {
            setRoundMode('lobby-chain'); setPlaying(false); setTimeLeft(0); setScoreSubmitStatus((current) => current === 'submitted' || walletHasSubmittedScore ? 'submitted' : 'needs-submit'); setScreen('game');
            if (chainRoundStartedRef.current !== String(activeChainMatchId)) recordedRoundRef.current = `${resetToken}:lobby-chain`;
          }
        } else if (phase === 'settled') {
          if (!playerDismissedMatch) {
            setPlaying(false); setLobbyCountdownActive(false); setTimeLeft(0); setRoundMode('lobby-chain');
            if (screen !== 'game') setScreen('game');
          }
          setScoreSubmitStatus((current) => current === 'idle' ? 'submitted' : current);
          if (chainLastLeaderboardRefreshRef.current !== String(activeChainMatchId)) { chainLastLeaderboardRefreshRef.current = String(activeChainMatchId); void refreshOnchainLeaderboard(); }
        } else if (phase === 'refunding') {
          // A claimed refund is final for this browser session. Do not let the poller
          // force the user back into the refund screen after they navigate to the menu.
          if (claimStatus !== 'claimed' && !playerDismissedMatch) {
            setPlaying(false); setLobbyCountdownActive(false); setRoundMode('lobby-chain');
            setLobbyStatus(`Match #${activeChainMatchId} did not reach ${MIN_LOBBY_PLAYERS} players or did not produce a score. Each entrant can claim their entry refund.`);
            if (screen !== 'lobby') setScreen('lobby');
          }
        }
      } catch (error) {
        if (!cancelled) console.warn('Wormhole City match refresh failed:', error);
      } finally {
        running = false;
      }
    };
    void poll();
    const timer = window.setInterval(poll, 2500);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [chainContractReady, walletConnected, activeChainMatchId, readChain, screen, roundMode, playing, startChainMatchGame, refreshOnchainLeaderboard, resetToken, walletHasSubmittedScore, claimStatus]);

  useEffect(() => {
    if (roundMode !== 'lobby-chain' || !activeChainMatchId || !liveWalletAddress) return;
    try {
      window.localStorage.setItem(`${MATCH_SCORE_STORAGE_PREFIX}${activeChainMatchId}:${String(liveWalletAddress).toLowerCase()}`, JSON.stringify({ matchId: String(activeChainMatchId), score: Number(hud.score) || 0, swallowed: Number(hud.swallowed) || 0, radius: Number(hud.radius) || START_RADIUS }));
    } catch { /* score recovery is best-effort only */ }
  }, [roundMode, activeChainMatchId, liveWalletAddress, hud.score, hud.swallowed, hud.radius]);

  const returnToMenu = useCallback(() => {
    if (roundMode === 'lobby-chain' && activeChainMatchId
      && (chainPhase === 'lobby'
        || (chainPhase === 'settled' && (claimStatus === 'claimed' || ownPayoutWei <= 0n))
        || (chainPhase === 'refunding' && claimStatus === 'claimed'))) {
      // Keep the result/refund poller from reopening a match after the player
      // explicitly returns to the menu. A claimed payout is final for this session.
      dismissedChainMatchRef.current = String(activeChainMatchId);
      try { window.sessionStorage.setItem(dismissedMatchStorageKey, String(activeChainMatchId)); } catch { /* session storage is optional */ }
    }
    if (roundMode === 'lobby-chain' && playing && chainPhase === 'playing') {
      setMessage('Your paid competitive match is in progress. Stay in this tab until the shared two-minute timer ends; the lobby cannot be paused.');
      return;
    }
    if (roundMode === 'lobby-chain' && showScoreSubmissionPanel
      && !walletHasSubmittedScore && scoreSubmitStatus !== 'submitted' && submissionSecondsRemaining > 0) {
      setMessage(`FINAL SCORE NOT SUBMITTED. Submit it before the ${formatTime(submissionSecondsRemaining)} deadline. Leaving now would forfeit your score from this match.`);
      return;
    }
    // After a refund is claimed, clear the active match state as well as its saved
    // id. Otherwise the polling effect sees phase=refunding and reopens the page.
    if (roundMode === 'lobby-chain' && chainPhase === 'refunding' && claimStatus === 'claimed') {
      clearMatchDismissal(activeChainMatchId);
      try { window.localStorage.removeItem(walletMatchStorageKey); } catch { /* storage is optional */ }
      try { window.localStorage.removeItem(`${MATCH_SCORE_STORAGE_PREFIX}${String(activeChainMatchId)}:${String(liveWalletAddress).toLowerCase()}`); } catch { /* score save is optional */ }
      setActiveChainMatchId('');
      setChainMatch(null);
      setClaimStatus('idle');
      setScoreSubmitStatus('idle');
      setChainError('');
    }
    setPlaying(false);
    setLobbyCountdownActive(false);
    setScreen('menu');
    setShopOpen(false);
    setInfoPanel('');
    setSpeedBoostActive(false);
    resetInputs();
  }, [resetInputs, roundMode, playing, chainPhase, claimStatus, ownPayoutWei, walletMatchStorageKey, activeChainMatchId, liveWalletAddress, dismissedMatchStorageKey, walletHasSubmittedScore, scoreSubmitStatus, submissionSecondsRemaining, showScoreSubmissionPanel]);

  const exitCompetitiveMatch = useCallback(() => {
    if (roundMode === 'lobby-chain' && chainPhase === 'submitting'
      && !walletHasSubmittedScore && scoreSubmitStatus !== 'submitted' && submissionSecondsRemaining > 0) {
      setMessage(`Submit your final score first. ${formatTime(submissionSecondsRemaining)} remain; leaving now would exclude your score.`);
      return;
    }
    onExit();
  }, [roundMode, showScoreSubmissionPanel, walletHasSubmittedScore, scoreSubmitStatus, submissionSecondsRemaining, onExit]);

  const handleMouseMove = useCallback((event) => {
    if (!isPlaying || (event.pointerType && event.pointerType !== 'mouse')) return;
    const canvas = event.currentTarget.querySelector('canvas');
    if (!canvas) return;
    const bounds = canvas.getBoundingClientRect();
    mouseInputRef.current = {
      active: true,
      x: ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      y: -(((event.clientY - bounds.top) / bounds.height) * 2 - 1),
    };
  }, [isPlaying]);

  const stopMouse = useCallback((event) => {
    if (!event?.pointerType || event.pointerType === 'mouse') mouseInputRef.current.active = false;
  }, []);

  const updateJoystick = useCallback((event) => {
    const target = joystickRef.current;
    if (!target) return;
    const bounds = target.getBoundingClientRect();
    const centerX = bounds.left + bounds.width / 2;
    const centerY = bounds.top + bounds.height / 2;
    const maxDistance = Math.max(10, bounds.width * 0.32);
    const dx = event.clientX - centerX;
    const dy = event.clientY - centerY;
    const distance = Math.hypot(dx, dy);
    const ratio = distance > maxDistance ? maxDistance / distance : 1;
    const px = dx * ratio;
    const py = dy * ratio;
    setJoystick({ x: px, y: py });
    touchInputRef.current = { active: true, x: px / maxDistance, z: py / maxDistance };
  }, []);

  const releaseJoystick = useCallback(() => {
    draggingRef.current = false;
    touchInputRef.current = { active: false, x: 0, z: 0 };
    setJoystick({ x: 0, y: 0 });
  }, []);

  const selectZoomOptic = (level) => {
    if (![2, 4, 8].includes(Number(level))) return;
    setZoomOptic(Number(level));
    setMessage(`${level}× tactical optic selected for preview testing. No payment taken.`);
  };

  const buyOnchainBoost = async () => {
    if (!chainReady) { setChainError('The game is still preparing. No payment was taken. Please try again shortly.'); return; }
    if (!chainBoostSupported) { setMessage('Speed Boost is temporarily unavailable. No payment was taken.'); return; }
    try {
      await sendChainTransaction('buyBoost', [], String(toWei(10)));
      await refreshChainProfile();
      setMessage('Speed Boost purchased. Activate it during a round for 2× movement for 30 seconds.');
    } catch (error) {
      setMessage(`Boost purchase failed. ${String(error?.message || error)}`);
    }
  };

  const useBoost = async () => {
    if (!isPlaying || speedBoostActive || customization.boosts < 1) return;
    if (chainContractReady) {
      if (!chainBoostSupported) {
        setMessage('Speed Boost is temporarily unavailable.');
        return;
      }
      if (!chainReady) { setMessage('The boost is unavailable right now. No payment was taken.'); return; }
      try {
        setMessage('Confirm the zero-ASE boost activation in your wallet…');
        await sendChainTransaction('activateBoost', [], '0');
        await refreshChainProfile();
        const inv = await readChain('getInventory', [liveWalletAddress]);
        setChainInventory(inv);
        const endsAt = Number(inv?.boostEndsAt || 0);
        const remaining = Math.max(0, Number(inv?.boostRemainingSeconds || 0));
        setChainBoostEndsAt(endsAt);
        setSpeedBoostSeconds(remaining);
        setSpeedBoostActive(inv?.boostActive === true && remaining > 0);
        if (!(inv?.boostActive === true && remaining > 0)) throw new Error('The transaction finished, but inventory does not report an active boost. Check the transaction receipt before retrying.');
        setMessage(`Speed Boost active: 2× movement for ${remaining} seconds.`);
      } catch (error) {
        setMessage('Speed Boost activation is still updating. Please wait while your boost status refreshes.');
      }
      return;
    }
    setCustomization((current) => ({ ...current, boosts: Math.max(0, current.boosts - 1) }));
    setSpeedBoostActive(true);
    setMessage('Local preview boost active for 30 seconds at 2× speed.');
  };

  const selectColor = async (option) => {
    const currentlyOwned = customization.ownedColors.includes(option.id);
    if (option.price === 0 || currentlyOwned) {
      setCustomization((current) => ({ ...current, colorId: option.id, color: option.color }));
      return;
    }
    if (!chainReady) { setChainError('Connect your wallet before buying colours. No payment was taken.'); return; }
    const id = COLOR_OPTIONS.findIndex((item) => item.id === option.id);
    if (id < 1 || id > 7) return;
    try {
      await sendChainTransaction('buyColor', [String(id)], String(toWei(5)));
      await refreshChainProfile();
      setCustomization((current) => ({ ...current, colorId: option.id, color: option.color }));
      setMessage(`${option.name} ring colour purchased and equipped.`);
    } catch (error) { setMessage(`Colour purchase failed. ${String(error?.message || error)}`); }
  };

  const selectRim = async (option) => {
    if (customization.ownedRims.includes(option.id)) {
      setCustomization((current) => ({ ...current, rimStyle: option.id }));
      return;
    }
    if (!chainReady) { setChainError('Connect your wallet before buying rim designs. No payment was taken.'); return; }
    const id = RIM_OPTIONS.findIndex((item) => item.id === option.id) + 1;
    if (id < 1 || id > 4) return;
    try {
      await sendChainTransaction('buyRim', [String(id)], String(toWei(5)));
      await refreshChainProfile();
      setCustomization((current) => ({ ...current, ownedRims: [...new Set([...current.ownedRims, option.id])], rimStyle: option.id }));
      setMessage(`${option.name} rim design purchased and equipped.`);
    } catch (error) { setMessage(`Rim purchase failed. ${String(error?.message || error)}`); }
  };

  const infoContent = {
    lobby: { title: 'Arena lobby', body: 'Join the shared Cartoon Town lobby, wait for the player countdown, and compete in a live arena match. Arena entry costs 10 ASE per player and requires at least two players.' },
    about: { title: 'About Wormhole City', body: 'Explore Cartoon Town, swallow city objects to grow, and compete in the shared arena. Practice Play is available with a 5 ASE entry. The live Arena Lobby remains open with a 10 ASE entry and a minimum of three players.' },
    privacy: { title: 'Privacy', body: 'Your player name, graphics quality and practice best are saved in this browser. Wallet actions require your approval.' },
    contact: { title: 'Contact', body: 'Community contact details will be added here soon.' },
  };

  return (
    <div className="wormhole-game wh-root">
      <style>{SHOP_STYLES}</style>
      <div className={`wh-chain-state ${chainStatus === 'ready' ? 'is-ready' : chainStatus === 'paused' ? 'is-warning' : 'is-error'}`}>
        <strong>{chainStatus === 'ready' ? 'WORMHOLE CITY READY' : chainStatus === 'paused' ? 'GAME TEMPORARILY PAUSED' : chainStatus === 'checking' ? 'PREPARING YOUR GAME…' : chainStatus === 'policy-mismatch' ? 'CONTRACT UPDATE REQUIRED' : 'RECONNECTING TO WORMHOLE CITY…'}</strong>
        <span>{chainStatus === 'ready' ? `Practice ${chainPolicy?.practiceFeeASE} ASE · arena ${chainPolicy?.entryFeeASE} ASE · minimum ${chainPolicy?.minimumPlayers} players` : chainStatus === 'paused' ? 'New entries are unavailable right now.' : chainStatus === 'policy-mismatch' ? (Number(chainPolicy?.submitSeconds) !== SCORE_SUBMISSION_SECONDS ? 'The deployed contract score-submission window does not match this build. Keep the game closed until the team-approved contract and matching frontend settings have been verified.' : 'The deployed contract rules do not match this preview.') : 'Checking game status…'}</span>
        <span>{walletConnected && liveWalletAddress ? `Wallet connected · ${playerName.trim() || 'Player'}` : 'Connect your wallet to play'}</span>
      </div>
      {chainError && !pendingPracticePayment && <div className="wh-chain-error wh-global-chain-error" role="alert"><span>{playerFacingError(chainError)}</span><button type="button" onClick={() => setChainError('')}>DISMISS</button></div>}
      {screen === 'game' ? (
        <header className="wh-game-topbar">
          <div><strong>WORMHOLE CITY</strong><span>{roundMode === 'practice' ? `PRACTICE · ${PRACTICE_ENTRY_ASE} ASE PAID · FOUR TRAINING RIVALS` : roundMode === 'lobby-chain' ? `ARENA MATCH #${activeChainMatchId || '—'} · ${LOBBY_ENTRY_ASE} ASE ENTRY` : `LOCAL ARENA PREVIEW · NO ENTRY`} · CARTOON TOWN · {playerName.trim() || 'Player'}</span></div>
          <div className="wh-top-buttons">
            {(customization.boosts > 0 || speedBoostActive) && <button type="button" onClick={useBoost} disabled={chainBusy || speedBoostActive || !isPlaying || customization.boosts < 1 || (chainContractReady && !chainBoostSupported)}>{speedBoostActive ? `BOOST ${speedBoostSeconds}s · 2×` : chainContractReady ? `ACTIVATE BOOST ×${customization.boosts}` : `USE BOOST ×${customization.boosts}`}</button>}
            <button type="button" onClick={() => setShopOpen(true)}>SHOP</button>
            <button type="button" onClick={returnToMenu}>MENU</button>
          </div>
        </header>
      ) : null}

      {screen === 'game' && <div className="wormhole-hud" aria-label="Practice round stats">
        <div className="wormhole-stat"><span>TIME LEFT</span><strong>{formatTime(timeLeft)}</strong></div>
        <div className="wormhole-stat"><span>SCORE</span><strong>{hud.score}</strong></div>
        <div className="wormhole-stat"><span>SWALLOWED</span><strong>{hud.swallowed}</strong></div>
        <div className="wormhole-stat"><span>SIZE</span><strong>{hud.radius.toFixed(2)}x</strong></div>
      </div>}

      {screen === 'game' && roundMode === 'lobby-chain' && <section className="wh-arena-live-roster" aria-label="Competitors in this match">
        <div className="wh-arena-live-roster-head">
          <strong>PLAYERS IN THIS ARENA</strong>
          <span>{chainPlayers.length} / {Number(chainPolicy?.maximumPlayers || 16)}</span>
        </div>
        <div className="wh-arena-live-roster-list">
          {chainPlayers.map((address, index) => {
            const local = sameAddress(address, liveWalletAddress);
            const profile = liveCompetitors.find((player) => sameAddress(player.wallet, address));
            return <div className={`wh-arena-live-player${local ? ' is-local' : profile ? ' is-live' : ''}`} key={address}>
              <span className="wh-arena-live-player-dot" />
              <span className="wh-arena-live-player-name">{local ? (playerName.trim() || 'You') : (profile?.name || 'Connecting…')}</span>
              <b>{local ? 'YOU' : profile ? 'LIVE' : 'JOINED'}</b>
            </div>;
          })}
        </div>
        <small>{realtimeStatus === 'connected' ? 'LIVE MULTIPLAYER SYNC' : realtimeStatus === 'not-configured' ? 'REAL-TIME SERVICE NOT CONFIGURED' : realtimeStatus === 'error' || realtimeStatus === 'disconnected' ? 'RECONNECTING TO LIVE ARENA…' : 'CONNECTING TO LIVE ARENA…'}</small>
      </section>}

      {screen === 'game' && roundMode === 'practice' && <div className="wh-practice-board" aria-label="Practice standings">
        <div className="wh-practice-board-title">PRACTICE STANDINGS <span>LOCAL TRAINING BOTS</span></div>
        {[{ id: 'player', name: playerName.trim() || 'You', color: customization.color, score: hud.score, player: true }, ...(hud.bots || [])].sort((a, b) => b.score - a.score).map((entry, index) => (
          <div className={`wh-practice-score-row${entry.player ? ' is-player' : ''}`} key={entry.id}>
            <span className="wh-standing-rank">{index + 1}</span><span className="wh-standing-dot" style={{ '--standing-colour': entry.color }} />
            <span className="wh-standing-name">{entry.player ? `${entry.name} (YOU)` : entry.name}</span><strong>{entry.active === false ? 'OUT' : entry.score}</strong>
          </div>
        ))}
      </div>}

      {screen === 'lobby' && <div className="wh-menu-shell wh-lobby-shell">
        <section className="wh-menu-card wh-lobby-card" aria-label="Wormhole City arena lobby">
          <div className="wh-eyebrow"><span className="wh-live-dot" /> ASENTUM TESTNET · MATCH #{activeChainMatchId || '—'}</div>
          <h1 className="wh-menu-title">CARTOON<br /><span>ARENA</span></h1>
          <p className="wh-menu-copy">Join the arena, wait for the shared countdown, and compete for the winner’s share of the entry pool.</p>
          {COMPETITION_PREVIEW && <div className="wh-competition-lobby-chip"><strong>COMPETITION PREVIEW</strong><span>4,000 ASE target · Top 2 · Event date TBA</span></div>}
          <div className="wh-countdown-panel">
            <small>{chainPhase === 'refunding' ? 'MINIMUM NOT MET · REFUND AVAILABLE' : chainPhase === 'settled' ? 'RESULT READY' : chainPhase === 'playing' ? 'MATCH IN PROGRESS' : chainPhase === 'submitting' ? 'WAITING FOR SCORES' : 'LOBBY COUNTDOWN'}</small>
            <strong>{chainPhase === 'lobby' ? formatTime(chainMatchCountdown) : chainPhase === 'playing' ? formatTime(Math.max(0, Math.ceil(Number(chainMatch?.endsAt || 0) - Date.now() / 1000))) : chainPhase === 'refunding' ? 'REFUND' : chainPhase === 'settled' ? 'RESULT' : '—'}</strong>
            <span>Shared lobby countdown: {formatTime(Number(chainPolicy?.lobbySeconds || LOBBY_COUNTDOWN_SECONDS))} → 2-minute match</span>
          </div>
          
          <div className="wh-player-slots" aria-label="Arena players">
            <div className="wh-player-slots-head"><strong>PLAYERS IN LOBBY</strong><span>{chainPlayers.length} / {Number(chainPolicy?.maximumPlayers || 16)} joined · {Number(chainMatch?.minP || chainPolicy?.minimumPlayers || MIN_LOBBY_PLAYERS)} minimum</span></div>
            <div className="wh-player-slot-list">
              {chainPlayers.slice(0, 16).map((address, index) => {
                const local = sameAddress(address, liveWalletAddress);
                const profile = liveCompetitors.find((player) => sameAddress(player.wallet, address));
                return <div className={`wh-player-slot${local ? ' is-local' : ''}`} key={`${address}-${index}`}><span className="wh-slot-dot" />{local ? (playerName.trim() || 'You') : (profile?.name || 'Connecting…')}<b>{local ? 'YOU' : profile ? 'JOINED' : 'SYNCING NAME'}</b></div>;
              })}
              {Array.from({ length: Math.max(0, Number(chainMatch?.minP || chainPolicy?.minimumPlayers || MIN_LOBBY_PLAYERS) - chainPlayers.length) }, (_, index) => <div className="wh-player-slot is-waiting" key={`waiting-${index}`}><span className="wh-slot-dot" />Waiting for player {chainPlayers.length + index + 1}<b>MINIMUM REQUIRED</b></div>)}
            </div>
            <p>{lobbyStatus}</p>
            <div className="wh-lobby-sync-status" role="status">
              <span className={realtimeStatus === 'connected' ? 'is-connected' : ''} />
              <strong>{realtimeStatus === 'connected' ? 'LIVE PLAYER SYNC CONNECTED' : realtimeStatus === 'error' || realtimeStatus === 'disconnected' ? 'RECONNECTING TO PLAYER SYNC' : realtimeStatus === 'not-configured' ? 'REALTIME SERVICE NOT CONFIGURED' : 'CONNECTING TO PLAYER SYNC'}</strong>
              <small>{liveCompetitors.filter((player) => chainPlayers.some((address) => sameAddress(address, player.wallet))).length} of {Math.max(0, chainPlayers.length - 1)} other player profiles received</small>
            </div>
          </div>
          <div className="wh-lobby-rules-grid">
            <div><small>ENTRY PER PLAYER</small><strong>{chainPolicy?.entryFeeASE || LOBBY_ENTRY_ASE} ASE</strong><span>Charged when you join</span></div>
            <div><small>MINIMUM PLAYERS</small><strong>{chainPolicy?.minimumPlayers || MIN_LOBBY_PLAYERS} real players</strong><span>{chainPolicy?.minimumPlayers || MIN_LOBBY_PLAYERS} real players required to start</span></div>
            <div><small>WINNER SHARE</small><strong>50% of pool</strong><span>Winner can claim the prize</span></div>
            <div><small>TREASURY SHARE</small><strong>50% of pool</strong><span>Retained by the house</span></div>
          </div>
          <div className="wh-pool-example"><strong>THIS MATCH POOL</strong><div><span>Total entry pool</span><b>{chainMatch?.totalPotASE || '0'} ASE</b></div><div><span>Winner's 50% share</span><b>{chainMatch?.prizeASE || (Number(chainMatch?.totalPotASE || 0) / 2).toString()} ASE</b></div><div><span>Treasury's 50% share</span><b>{chainMatch?.houseASE || (Number(chainMatch?.totalPotASE || 0) / 2).toString()} ASE</b></div></div>
          
          {chainError && !pendingPracticePayment && <div className="wh-chain-error" role="alert">{playerFacingError(chainError)}</div>}
          <div className="wh-menu-actions">
            {chainPhase === 'refunding' && <button type="button" className="wh-menu-primary" disabled={chainBusy || ownPayoutWei <= 0n || !chainContractReady || !isChainParticipant} onClick={claimOnchainPrize}>{claimStatus === 'claiming' ? 'CLAIMING REFUND…' : ownPayoutWei > 0n ? `CLAIM ${chainMatch?.feeASE || LOBBY_ENTRY_ASE} ASE REFUND` : claimStatus === 'claimed' ? 'REFUND CLAIMED' : 'NO REFUND OWED'}</button>}
            {chainPhase === 'settled' && <button type="button" className="wh-menu-primary" onClick={() => { setRoundMode('lobby-chain'); setPlaying(false); setTimeLeft(0); setScreen('game'); }}>VIEW MATCH RESULT</button>}
            {chainPhase === 'lobby' && <button type="button" className="wh-menu-secondary" disabled={chainBusy} onClick={() => refreshCurrentChainMatch(activeChainMatchId).catch((error) => setChainError(String(error?.message || error)))}>REFRESH LOBBY STATUS</button>}
            <button type="button" className="wh-menu-secondary" onClick={returnToMenu}>BACK TO MENU · MATCH CONTINUES</button>
            <button type="button" className="wh-menu-secondary" onClick={onExit}>BACK TO ASE-PLAY</button>
          </div>
        </section>
      </div>}

      <div className="wormhole-viewport wh-main-viewport" onPointerMove={handleMouseMove} onPointerLeave={stopMouse}>
        {screen === 'game' && <div className="wh-optics-control" aria-label="Tactical zoom optics">
          <span className="wh-optics-label">OPTICS</span>
          <button type="button" className={`wh-sound-button${soundEnabled ? ' is-active' : ''}`} onClick={toggleGameSound} aria-pressed={soundEnabled} title={soundEnabled ? 'Turn game sounds off' : 'Turn game sounds on'}>
            <strong>♪</strong><small>SOUND {soundEnabled ? 'ON' : 'OFF'}</small>
          </button>
          {ZOOM_OPTIC_OPTIONS.map((option) => {
            const owned = ownedZoomOptics.includes(option.level);
            const locked = option.level > 2 && !owned;
            return <button key={option.level} type="button" className={`wh-optic-button${zoomOptic === option.level ? ' is-active' : ''}${locked ? ' is-locked' : ''}`} onClick={() => selectZoomOptic(option.level)} disabled={locked && !chainOpticsSupported} title={locked ? `${option.price} ASE · V12 optic contract support required` : `${option.level}× tactical view`}>
              <strong>{option.level}×</strong><small>{option.price === 0 ? 'FREE' : owned ? 'OWNED' : `${option.price} ASE`}</small>
            </button>;
          })}
        </div>}
        <Canvas
          camera={{ position: [0, 26, 21], fov: 42, near: 0.1, far: 520 }}
          dpr={graphicsQuality === 'High' ? [1, 1.12] : graphicsQuality === 'Medium' ? 0.9 : 0.68}
          gl={{ antialias: graphicsQuality === 'High', powerPreference: 'high-performance', alpha: false }}
          shadows={graphicsQuality === 'High'}
          frameloop={isPlaying ? 'always' : 'demand'}
          onCreated={({ gl }) => {
            gl.setClearColor('#176f91', 1);
            gl.outputColorSpace = THREE.SRGBColorSpace;
            gl.toneMapping = THREE.ACESFilmicToneMapping;
            gl.toneMappingExposure = graphicsQuality === 'High' ? 1.12 : graphicsQuality === 'Medium' ? 1.04 : 1.0;
          }}
        >
          <Suspense fallback={null}>
            <RendererQuality quality={graphicsQuality} />
            <AdaptiveRenderScale quality={graphicsQuality} />
            <Arena
              key={resetToken}
              resetToken={resetToken}
              worldSeed={roundMode === 'lobby-chain' ? (Number(activeChainMatchId) || 1) : resetToken}
              spawnX={competitiveSpawnX}
              spawnZ={competitiveSpawnZ}
              playing={isPlaying}
              onStats={updateStats}
              onMessage={updateMessage}
              touchInputRef={touchInputRef}
              mouseInputRef={mouseInputRef}
              customization={customization}
              speedBoostActive={speedBoostActive}
              showBots={roundMode === 'practice'}
              graphicsQuality={graphicsQuality}
              zoomOptic={zoomOptic}
              onNetworkState={sendArenaState}
              onSwallow={sendArenaSwallow}
              remoteSwallowEventsRef={remoteSwallowEventsRef}
              localSwallowAcksRef={localSwallowAcksRef}
              livePlayers={liveCompetitors}
              livePlayersRef={livePlayersRef}
              localWalletAddress={liveWalletAddress}
            />
          </Suspense>
        </Canvas>

        {screen === 'menu' && <div className="wh-menu-shell">
          <section className="wh-menu-card" aria-label="Wormhole City main menu">
            {COMPETITION_PREVIEW ? (
              <div className="wh-competition-only">
                <div className="wh-competition-only-kicker"><span className="wh-live-dot" /> ASE-PLAY · SPECIAL EVENT PREVIEW</div>
                <h1 className="wh-competition-only-title">WORMHOLE <span>CITY</span></h1>
                <p className="wh-competition-only-copy">A special arena built for the $PLAY community. First, prove that real players can see each other and compete in the same live match.</p>
                <div className="wh-competition-only-prize">
                  <small>PREVIEW PRIZE POOL TARGET · TOP TWO FINISHERS</small>
                  <strong>4,000 <span>ASE</span></strong>
                </div>
                <div className="wh-competition-only-facts">
                  <div><small>EVENT ENTRY</small><strong>1 ASE <em>planned</em></strong></div>
                  <div><small>AI RIVALS</small><strong>2 <em>phase 2</em></strong></div>
                  <div><small>EVENT DATE</small><strong>TBA</strong></div>
                </div>
                <label className="wh-player-label" htmlFor="wh-player-name">YOUR COMPETITION NAME</label>
                <input id="wh-player-name" className="wh-player-input" maxLength={18} value={playerName} onChange={(event) => setPlayerName(event.target.value)} placeholder="Enter a name" />
                <button type="button" className="wh-competition-only-join" disabled={!chainReady || chainBusy || currentMatchNeedsResolution || Boolean(pendingPracticePayment) || LOBBY_MAINTENANCE} onClick={joinLobby}>
                  {LOBBY_MAINTENANCE ? 'ARENA ON MAINTENANCE' : !walletConnected ? 'CONNECT WALLET & TEST LIVE LOBBY' : chainBusy ? 'CONNECTING TO ARENA…' : `JOIN LIVE TEST · ${chainPolicy?.entryFeeASE || LOBBY_ENTRY_ASE} ASE`}
                </button>
                {activeChainMatchId && ['lobby', 'playing', 'submitting', 'refunding', 'settled'].includes(chainPhase) && (
                  <button type="button" className="wh-competition-only-resume" onClick={resumeActiveChainMatch}>RESUME YOUR ACTIVE MATCH #{activeChainMatchId}</button>
                )}
                <div className="wh-competition-only-note">
                  <span>TEST MODE</span>
                  <p>V12 still charges its configured <strong>{chainPolicy?.entryFeeASE || LOBBY_ENTRY_ASE} ASE</strong> entry. The planned 1 ASE event fee is not active yet. The two AI rivals will only be added after live multiplayer sync passes. Event date and time will be announced.</p>
                </div>
                <button type="button" className="wh-competition-only-back" onClick={onExit}>← Back to ASE-PLAY</button>
              </div>
            ) : (
              <>

            <div className="wh-eyebrow"><span className="wh-live-dot" /> ASENTUM TESTNET · CARTOON TOWN</div>
            <h1 className="wh-menu-title">WORMHOLE<br /><span>CITY</span></h1>
            <p className="wh-menu-copy">Become the hole. Swallow the city. Grow bigger with every clean catch. Explore Cartoon Town: a planned square coastal town with tree-lined boulevards, landscaped residential blocks, pocket parks, and a landmark plaza. Forested streets and the ocean-and-mountain boundary make this first map feel like its own little world.</p>
            <label className="wh-player-label" htmlFor="wh-player-name">PLAYER NAME</label>
            <input id="wh-player-name" className="wh-player-input" maxLength={18} value={playerName} onChange={(event) => setPlayerName(event.target.value)} placeholder="Enter a name" />
            <div className="wh-menu-actions">
              <button type="button" className="wh-menu-primary" disabled={!chainReady || chainBusy || currentMatchNeedsResolution} onClick={startPractice}>{chainBusy ? 'WAITING FOR WALLET…' : (pendingPracticePayment || chainPractice?.active === true || Number(chainPractice?.availableCredits ?? chainPractice?.credits ?? 0) > 0) ? 'RESUME PRACTICE' : `PLAY PRACTICE · ${chainPolicy?.practiceFeeASE || PRACTICE_ENTRY_ASE} ASE`}</button>
              <button type="button" className="wh-menu-secondary" disabled={LOBBY_MAINTENANCE || !chainReady || chainBusy || currentMatchNeedsResolution || Boolean(pendingPracticePayment)} onClick={joinLobby}>{LOBBY_MAINTENANCE ? 'LOBBY ON MAINTENANCE' : `JOIN PREVIEW LOBBY · ${chainPolicy?.entryFeeASE || LOBBY_ENTRY_ASE} ASE`}</button>
              <button type="button" className="wh-menu-secondary" onClick={() => setShopOpen(true)}>SHOP &amp; INVENTORY</button>
              {activeChainMatchId && ['lobby', 'playing', 'submitting', 'refunding', 'settled'].includes(chainPhase) && <button type="button" className="wh-menu-secondary" onClick={resumeActiveChainMatch}>RESUME MATCH #{activeChainMatchId}</button>}
              {!contractConfigured && <button type="button" className="wh-menu-secondary" onClick={beginLocalPreviewOnly}>FREE LOCAL MOVEMENT TEST · NO ASE</button>}
            </div>
            {pendingPracticePayment && <p className="wh-payment-status" role="status">{walletConnected && liveWalletAddress && sameAddress(pendingPracticePayment.address, liveWalletAddress) ? 'Your previous practice payment is being checked. If its credit is available, select RESUME PRACTICE to approve the zero-ASE session start. No new payment will be taken.' : 'Reconnect the wallet used for your pending practice entry. No new payment is needed.'}</p>}
            <section className="wh-room-browser" aria-label="Live Wormhole City arena rooms">
              <div className="wh-room-browser-head">
                <div><small>LIVE MATCHMAKING</small><h3>ARENA ROOM</h3><p>Join the waiting lobby. Once its countdown ends, another lobby can open while that match is playing.</p></div>
                <button type="button" onClick={() => void refreshArenaRooms()} disabled={arenaRoomsStatus === 'checking'}>↻ REFRESH</button>
              </div>
              {arenaRoomsStatus === 'error' && arenaRooms.length === 0 ? (
                <p className="wh-room-browser-empty">Could not load the open arena. Check your connection and refresh.</p>
              ) : arenaRooms.length === 0 ? (
                <p className="wh-room-browser-empty">{arenaRoomsStatus === 'checking' ? 'Checking the live arena…' : 'No open arena yet. Join to create the next shared room.'}</p>
              ) : arenaRooms.map((room) => {
                const seconds = Math.max(0, Math.ceil(Number(room.lobbyEndsAt || 0) - roomClockNowMs / 1000));
                return <article className="wh-room-card is-open" key={room.id}>
                  <div className="wh-room-card-top"><div><strong>OPEN ARENA</strong><span className="wh-room-state is-waiting">WAITING FOR PLAYERS</span></div><b>STARTS IN {formatTime(seconds)}</b></div>
                  <div className="wh-room-facts">
                    <div><small>PLAYERS</small><strong>{room.players.length}/16</strong></div>
                    <div><small>ENTRY</small><strong>{chainPolicy?.entryFeeASE || LOBBY_ENTRY_ASE} ASE</strong></div>
                    <div><small>MINIMUM</small><strong>{room.minPlayers} players</strong></div>
                  </div>
                  <div className="wh-room-players">
                    {room.players.map((address) => {
                      const local = sameAddress(address, liveWalletAddress);
                      const profile = liveCompetitors.find((player) => sameAddress(player.wallet, address));
                      return <span key={address}>{local ? (playerName.trim() || 'You') : (profile?.name || 'Connecting…')}</span>;
                    })}
                  </div>
                  <button type="button" className="wh-room-join" disabled={!chainReady || chainBusy || currentMatchNeedsResolution || Boolean(pendingPracticePayment) || !room.isOpenLobby || room.players.length >= Number(chainPolicy?.maximumPlayers || 16)} onClick={joinLobby}>
                    {room.players.length >= Number(chainPolicy?.maximumPlayers || 16) ? 'ROOM FULL' : walletConnected ? `JOIN THIS ROOM · ${chainPolicy?.entryFeeASE || LOBBY_ENTRY_ASE} ASE` : 'CONNECT WALLET TO JOIN'}
                  </button>
                </article>;
              })}
              <p className="wh-room-browser-note">Only one waiting lobby is open at a time. When its countdown ends, that match keeps running and a fresh lobby can open. Each wallet must resolve its own active match before entering another.</p>
            </section>
            <div className="wh-entry-notice"><strong>ARENA TESTING</strong><span>Practice Play: <strong>AVAILABLE</strong> · entry fee: {chainPolicy?.practiceFeeASE || PRACTICE_ENTRY_ASE} ASE.</span><span>Arena: <strong>LIVE LOBBY OPEN</strong> · testnet competitive entries remain available. Entry fee: {chainPolicy?.entryFeeASE || LOBBY_ENTRY_ASE} ASE · minimum {chainPolicy?.minimumPlayers || MIN_LOBBY_PLAYERS} players.</span><span>Zoom Optics: 2×, 4× and 8× are unlocked free for preview testing. No optic purchase payment will be taken.</span></div>
            <div className="wh-map-card">
              <div className="wh-map-art"><img src="/cartoon-town-map.webp" alt="Cartoon Town map preview" loading="eager" /><span>MAP 01</span></div>
              <div className="wh-map-meta"><strong>Cartoon Town · Tree-Lined Coast</strong><small>Colourful city blocks · tree-lined streets · pocket parks<br />Coastal map · shared multiplayer arena · minimum 3 players</small></div>
            </div>
            <section className="wh-weekly-panel" aria-label="All-time top three high scores"><div className="wh-weekly-panel-head"><div><small>ALL TIME</small><h3>TOP 3 HIGH SCORES</h3></div><span>{chainContractReady ? 'LOBBY PLAY ONLY' : 'V12 NOT CONNECTED'}</span></div>{weeklyTop3.length ? <div className="wh-weekly-entries">{weeklyTop3.map((entry, index) => <div className="wh-weekly-entry" key={entry.playerKey}><span className="wh-weekly-rank">{index + 1}</span><span className="wh-weekly-name">{entry.name}</span><strong>{Number(entry.score).toLocaleString()}</strong></div>)}</div> : <p className="wh-weekly-empty">{chainContractReady ? (weeklyLeaderboardStatus === 'error' ? 'Could not load all-time scores. Retrying automatically…' : weeklyLeaderboardStatus !== 'ready' ? 'Loading all-time scores…' : 'No all-time scores yet.') : 'Connect to the deployed V12 leaderboard to view all-time scores.'}</p>}<p className="wh-weekly-disclaimer">All-time rankings are read directly from the Wormhole City V12 contract and include competitive Lobby Play only. Practice scores are excluded.</p></section>
            <div className="wh-personal-best"><span>PREVIOUS PRACTICE PERSONAL BEST</span><strong>{currentPracticeBest.toLocaleString()}</strong><small>Saved on this device.</small></div>
            <div className="wh-menu-utility">
              <div><label htmlFor="wh-graphics">GRAPHICS QUALITY</label><select id="wh-graphics" className="wh-quality-select" value={graphicsQuality} onChange={(event) => setGraphicsQuality(event.target.value)}><option>High</option><option>Medium</option><option>Low</option></select></div>
              <div><label>YOUR INVENTORY</label><div className="wh-inventory"><span>Speed boosts</span><strong>{customization.boosts}</strong></div></div>
            </div>
            <nav className="wh-menu-links" aria-label="Information"><button type="button" onClick={() => setInfoPanel('about')}>About</button><button type="button" onClick={() => setInfoPanel('privacy')}>Privacy</button><button type="button" onClick={() => setInfoPanel('contact')}>Contact</button><button type="button" onClick={onExit}>Back to ASE-PLAY lobby</button></nav>
          
              </>
            )}</section>
        </div>}

        {screen === 'game' && !playing && <div className="wh-end-screen">
          <div className="wormhole-end-card">
            <div className="wh-eyebrow">CARTOON TOWN · {roundMode === 'practice' ? 'PRACTICE ROUND' : roundMode === 'lobby-chain' ? `ARENA MATCH #${activeChainMatchId || '—'}` : 'LOCAL ARENA PREVIEW'}</div>
            <h2>ROUND COMPLETE</h2>
            <div className="wh-final-score"><span>YOUR FINAL SCORE</span><strong>{hud.score.toLocaleString()}</strong><small>{hud.swallowed} OBJECTS SWALLOWED</small></div>
            <p>{playerName.trim() || 'Player'}, {roundMode === 'practice' ? `your ${PRACTICE_ENTRY_ASE} ASE practice entry is complete. Your best score is ${Math.max(currentPracticeBest, hud.score).toLocaleString()} and is saved on this device.` : roundMode === 'lobby-chain' ? (walletHasSubmittedScore || scoreSubmitStatus === 'submitted' ? 'Your arena score is submitted. Check the on-chain match result and prize amount below.' : showScoreSubmissionPanel ? `Your match has ended. Submit your final score before the ${formatTime(submissionSecondsRemaining)} on-chain deadline.` : chainPhase === 'settled' ? 'The match has been finalized. Check the on-chain result below.' : 'Your match is finishing. Checking the on-chain score submission window…') : 'This was a free local arena preview. No payment was taken.'}</p>
            {roundMode === 'practice' && <div className="wh-end-standings">{[{ id: 'player', name: playerName.trim() || 'You', score: hud.score }, ...(hud.bots || [])].sort((a, b) => b.score - a.score).map((entry, index) => <div key={entry.id}><span>{index + 1}. {entry.name}{entry.id === 'player' ? ' (YOU)' : ''}</span><strong>{entry.score}</strong></div>)}</div>}
            {roundMode === 'lobby-chain' && <div className="wh-onchain-result-panel">
              <div className="wh-weekly-panel-head"><div><small>MATCH RESULT</small><h3>{chainPhase === 'settled' ? 'WINNER DETERMINED' : chainPhase === 'refunding' ? 'ENTRY REFUND AVAILABLE' : chainPhase === 'submitting' ? 'WAITING FOR SCORES' : 'SUBMISSION STATUS'}</h3></div><span>MATCH #{activeChainMatchId || '—'}</span></div>
              {showScoreSubmissionPanel && <div className="wh-score-deadline" role="status" aria-live="polite">
                <div className="wh-score-deadline-head"><span>FINAL SCORE DEADLINE</span><strong>{formatTime(submissionSecondsRemaining)}</strong></div>
                <p>{walletHasSubmittedScore || scoreSubmitStatus === 'submitted'
                  ? 'Your score is recorded. The result finalizes when every entrant submits or this timer expires.'
                  : 'Submit your final score now. Your score is only counted after the on-chain submission confirms.'}</p>
                <small>When time expires, the highest submitted score wins the 50% prize. Entrants who did not submit are excluded. If nobody submits, the contract makes entry refunds available.</small>
              </div>}
              {chainPhase === 'settled' ? <>
                <div className="wh-chain-winner"><span>MATCH WINNER</span><strong>{isChainWinner ? `${playerName.trim() || 'You'} (YOU)` : (Object.entries(chainMatch?.runs || {}).find(([wallet]) => sameAddress(wallet, chainMatch?.winner))?.[1]?.n || 'Winner')}</strong></div>
                <div className="wh-pool-example"><div><span>Total lobby pool</span><b>{chainMatch?.totalPotASE || '0'} ASE</b></div><div><span>Winner prize (50%)</span><b>{chainMatch?.prizeASE || '0'} ASE</b></div><div><span>Treasury share (50%)</span><b>{chainMatch?.houseASE || '0'} ASE</b></div><div><span>Scores submitted</span><b>{Number(chainMatch?.submitted || Object.keys(chainMatch?.runs || {}).length)}/{chainPlayers.length}</b></div></div>
                <div className="wh-match-score-list"><div className="wh-match-score-heading">MATCH SCORES</div>{Object.entries(chainMatch?.runs || {}).sort((a, b) => Number(b[1]?.s ?? b[1]?.score ?? 0) - Number(a[1]?.s ?? a[1]?.score ?? 0)).map(([address, record], index) => <div className={sameAddress(address, chainMatch?.winner) ? 'is-match-winner' : ''} key={address}><span>{index + 1}. {sameAddress(address, liveWalletAddress) ? `${playerName.trim() || 'You'} (YOU)` : (String(record?.n || '').trim() || 'Player')}</span><strong>{Number(record?.s ?? record?.score ?? 0).toLocaleString()}</strong></div>)}</div>
                {isChainWinner && ownPayoutWei > 0n && claimStatus !== 'claimed' ? <button type="button" className="wh-claim-prize-button" disabled={chainBusy || !chainContractReady} onClick={claimOnchainPrize}>{claimStatus === 'claiming' ? 'CLAIMING PRIZE…' : `CLAIM PRIZE · ${chainMatch?.prizeASE || Number(ownPayoutWei) / Number(WEI_PER_ASE)} ASE`}</button> : isChainWinner ? <p className="wh-lobby-preview-note">Your prize has already been claimed, or no payout is due to this wallet.</p> : walletHasSubmittedScore ? <p className="wh-lobby-preview-note">Your score was submitted, but another entrant recorded the winning score.</p> : <p className="wh-lobby-preview-note">This wallet did not submit a score before the deadline, so it was excluded from the final ranking.</p>}
                
              </> : chainPhase === 'refunding' ? <>
                <p>There weren’t enough players or the match could not be completed. Eligible players can claim their entry refund below.</p>
                <button type="button" className="wh-claim-prize-button" disabled={chainBusy || ownPayoutWei <= 0n || !isChainParticipant || !chainContractReady} onClick={claimOnchainPrize}>{claimStatus === 'claiming' ? 'CLAIMING REFUND…' : claimStatus === 'claimed' ? 'REFUND CLAIMED' : ownPayoutWei > 0n ? 'CLAIM ENTRY REFUND' : 'NO REFUND OWED'}</button>
              </> : <>
                <p>{walletHasSubmittedScore || scoreSubmitStatus === 'submitted'
                  ? 'Your score is recorded on-chain. The result will finalize when every entrant submits or the submission timer expires.'
                  : `Your match has ended. Submit your final score within ${formatTime(submissionSecondsRemaining)}. Do not leave before the transaction confirms.`}</p>
                {!walletHasSubmittedScore && scoreSubmitStatus !== 'submitted' && submissionSecondsRemaining > 0 && <button type="button" className="wh-claim-prize-button" disabled={chainBusy || !chainContractReady || scoreSubmitStatus === 'submitting'} onClick={submitOnchainScore}>{scoreSubmitStatus === 'submitting' ? 'SUBMITTING SCORE…' : scoreSubmitStatus === 'failed' ? `RETRY SUBMISSION · ${formatTime(submissionSecondsRemaining)}` : `SUBMIT SCORE · ${formatTime(submissionSecondsRemaining)} LEFT`}</button>}
                {!walletHasSubmittedScore && scoreSubmitStatus !== 'submitted' && submissionSecondsRemaining <= 0 && <p className="wh-lobby-preview-note">The submission deadline has expired. This wallet's score was not recorded and cannot be added to the result.</p>}
                <div className="wh-weekly-entries"><div className="wh-weekly-entry"><span className="wh-weekly-rank">✓</span><span className="wh-weekly-name">Scores submitted</span><strong>{Number(chainMatch?.submitted || Object.keys(chainMatch?.runs || {}).length)}/{chainPlayers.length}</strong></div></div>
              </>}
            </div>}
            {roundMode === 'lobby-preview' && <div className="wh-lobby-preview-note">Local preview only. No payment was taken.</div>}
            {chainError && !pendingPracticePayment && <div className="wh-chain-error" role="alert">{playerFacingError(chainError)}</div>}
            <div className="wormhole-end-actions">{roundMode === 'practice' && <button type="button" onClick={startPractice}>PLAY PRACTICE AGAIN · {chainPolicy?.practiceFeeASE || PRACTICE_ENTRY_ASE} ASE</button>}<button type="button" onClick={returnToMenu}>MAIN MENU</button><button type="button" onClick={exitCompetitiveMatch}>BACK TO ASE-PLAY</button></div>
          </div>
        </div>}
      </div>

      {screen === 'game' && <>
        <div className="wormhole-message" aria-live="polite">{message}</div>
        <div className="wormhole-controls-row">
          <div className="wormhole-controls-hint">PC: move mouse to guide your hole · WASD / arrows also work</div>
          <div className="wormhole-mobile-controls">
            <div className="wormhole-joystick" ref={joystickRef} onPointerDown={(event) => { draggingRef.current = true; event.currentTarget.setPointerCapture?.(event.pointerId); updateJoystick(event); }} onPointerMove={(event) => { if (draggingRef.current) updateJoystick(event); }} onPointerUp={releaseJoystick} onPointerCancel={releaseJoystick} onLostPointerCapture={releaseJoystick} role="application" aria-label="Touch movement joystick"><div className="wormhole-joystick-knob" style={{ transform: `translate(${joystick.x}px, ${joystick.y}px)` }} /></div><span>TOUCH MOVE</span>
          </div>
        </div>
      </>}

      {shopOpen && <div className="wormhole-shop-overlay" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setShopOpen(false); }}>
        <aside className="wormhole-shop" role="dialog" aria-modal="true" aria-label="Wormhole City shop">
          <div className="wormhole-shop-header"><div className="wormhole-shop-title-wrap"><h3>City Shop</h3><div className="wormhole-shop-note">Your owned items and colours stay linked to your connected wallet.</div></div><button type="button" className="wormhole-shop-close" onClick={() => setShopOpen(false)} aria-label="Close shop">×</button></div>
          <div className="wh-inventory"><span>Speed boosts owned</span><strong>{customization.boosts}</strong></div>
          <div className="wormhole-shop-grid">
            <div className="wormhole-shop-item"><div className="wormhole-shop-item-heading"><h4>Zoom Optics</h4><span className="wormhole-shop-price">PREVIEW TEST · ALL FREE</span></div><p>Expand your tactical view to spot useful targets earlier. Optics change camera visibility only; they do not change movement, swallowing range, size or score.</p><div className="wh-optic-shop-grid">{ZOOM_OPTIC_OPTIONS.map((option) => <button key={option.level} type="button" className={`wh-optic-shop-button${zoomOptic === option.level ? ' is-active' : ''}`} onClick={() => selectZoomOptic(option.level)}>{option.level}× · FREE{zoomOptic === option.level ? ' · ACTIVE' : ''}</button>)}</div><small className="wh-shop-contract-warning">All three optics are unlocked for this preview only. Selecting 4× or 8× does not send an ASE transaction. Paid optic purchases are not enabled.</small></div>
            <div className="wormhole-shop-item"><div className="wormhole-shop-item-heading"><h4>Speed Boost</h4><span className="wormhole-shop-price">10 ASE</span></div><p>Buy one boost, then activate it during a round for 2× movement speed for 30 seconds. Activation uses one owned boost.</p><button type="button" className="wormhole-shop-button" disabled={!chainReady || chainBusy || !chainBoostSupported || Boolean(pendingPracticePayment)} onClick={buyOnchainBoost}>{!chainBoostSupported ? 'BOOST UNAVAILABLE' : chainBusy ? 'WAITING FOR WALLET…' : 'BUY SPEED BOOST · 10 ASE'}</button><small className="wh-shop-contract-warning">{chainBoostSupported ? `${customization.boosts} boost${customization.boosts === 1 ? '' : 's'} owned · activate while playing` : 'Speed Boost is temporarily unavailable.'}</small></div>
            <div className="wormhole-shop-item"><div className="wormhole-shop-item-heading"><h4>Ring Colours</h4><span className="wormhole-shop-price">5 ASE each</span></div><p>Eight colours. Cyan is free; all other colours can be unlocked and equipped. Your chosen colour also tints the rim design.</p><div className="wh-colour-grid">{COLOR_OPTIONS.map((option) => { const owned = customization.ownedColors.includes(option.id); const active = customization.colorId === option.id; return <button key={option.id} type="button" className={`wh-colour-option${active ? ' active' : ''}`} onClick={() => selectColor(option)} title={`${option.name}${option.price === 0 ? ' · Free' : owned ? ' · Owned' : ' · Preview unlock for 5 ASE'}`}><span className="wh-colour-dot" style={{ '--swatch': option.color }} /><span>{option.name}</span><strong>{option.price === 0 ? 'FREE' : owned ? (active ? 'EQUIPPED' : 'OWNED') : '5 ASE'}</strong></button>; })}</div></div>
            <div className="wormhole-shop-item"><div className="wormhole-shop-item-heading"><h4>Rim Designs</h4><span className="wormhole-shop-price">5 ASE each</span></div><p>Decorative details only. Flower, Star, Gear and Halo never affect movement, swallowing, size or score.</p><div className="wh-rim-grid">{RIM_OPTIONS.map((option) => { const owned = customization.ownedRims.includes(option.id); const active = customization.rimStyle === option.id; const icon = { flower: '✿', star: '✦', gear: '⚙', halo: '◎' }[option.id]; return <button key={option.id} type="button" className={`wh-rim-option${active ? ' active' : ''}`} onClick={() => selectRim(option)} title={`${option.name}${owned ? ' · Owned' : ' · Preview unlock for 5 ASE'}`}><span><span className="wh-rim-icon" style={{ '--rim-colour': customization.color }}>{icon}</span> {option.name}</span><strong>{active ? 'ON' : owned ? 'OWNED' : '5 ASE'}</strong></button>; })}</div><button type="button" className="wormhole-shop-button" style={{ marginTop: 9 }} onClick={() => setCustomization((current) => ({ ...current, rimStyle: 'plain' }))}>Use plain rim</button></div>
          </div>
          <p className="wormhole-shop-status">An owned Speed Boost gives 2× movement speed for 30 seconds. Ring colours and rim designs are cosmetic only.</p>
        </aside>
      </div>}

      {infoPanel && infoContent[infoPanel] && <div className="wormhole-info-overlay" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setInfoPanel(''); }}><section className="wh-info-card" role="dialog" aria-modal="true" aria-label={infoContent[infoPanel].title}><h2>{infoContent[infoPanel].title}</h2><p>{infoContent[infoPanel].body}</p><button type="button" onClick={() => setInfoPanel('')}>GOT IT</button></section></div>}

      <footer className="wormhole-footnote">Cartoon Town · Practice Play {PRACTICE_ENTRY_ASE} ASE · Arena {LOBBY_ENTRY_ASE} ASE · minimum {MIN_LOBBY_PLAYERS} players · lobby {formatTime(Number(chainPolicy?.lobbySeconds || LOBBY_COUNTDOWN_SECONDS))} · 2-minute match · winner 50% / house 50%.</footer>
    </div>
  );
}
