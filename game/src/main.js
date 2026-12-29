// Granite House — a complete top-down curling game in one module.
//
// You (crimson) play four ends against the Granite AI (teal), eight
// stones each per end, alternating deliveries, hammer to whoever did
// not score last end. Aim with the mouse, set weight with W/S or the
// wheel and curl with A/D, deliver with Space or a click, then sweep
// by holding the mouse button or Space while your stone slides:
// sweeping polishes the ice ahead of it, so it runs farther and
// curls less, and the brush leaves a visible trail on the sheet.
// Stones collide, guards block, takeouts clear the house, and only
// the team with the stone nearest the button scores, one point for
// every stone of theirs nearer than the opponent's best. Everything
// is drawn on one canvas; there are no assets and no network calls.
//
// Screenshot scenes: ?shot=aim|slide|house|score stages a real
// mid-game position (stones of both teams, brush trail, end, hammer
// and score on screen), paints it and sets window.__shotReady.

const W = 1280;
const H = 720;
const SHEET = { x: 64, y: 96, w: 1152, h: 528 };
const HOUSE = { x: 1024, y: 360, r: [148, 98, 54, 17] };
const HACK = { x: 168, y: 360 };
const STONE_R = 17;
const ENDS = 4;
const STONES_PER_END = 8;
const FRICTION = 52; // px/s^2 of ice drag on a sliding stone
const YOU = 0;
const AI = 1;
const TEAM = [
  { name: 'You', color: '#c62f3b', dark: '#7e1a24', light: '#ff8a7a' },
  { name: 'Granite AI', color: '#147d8a', dark: '#0a4a54', light: '#63d2dd' },
];

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const status = document.getElementById('status');
const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');

// Deterministic pebble speckle for the ice, same every load.
const pebbles = [];
{
  let seed = 20261229;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
  for (let i = 0; i < 900; i++) {
    pebbles.push({
      x: SHEET.x + rand() * SHEET.w,
      y: SHEET.y + rand() * SHEET.h,
      r: 0.8 + rand() * 1.8,
      a: 0.05 + rand() * 0.12,
    });
  }
}

const game = {
  screen: 'title', // title | aim | slide | ai-think | end-card | over
  end: 1,
  hammer: YOU,
  scores: [0, 0],
  endScores: [],
  thrown: [0, 0],
  turn: YOU,
  stones: [], // {x,y,vx,vy,team,spin,moving,dead}
  aimAngle: 0, // radians from straight down-sheet
  weight: 0.62, // 0..1 of full delivery speed
  curl: 1, // -1 in-turn, +1 out-turn (sign of lateral bend)
  sweeping: false,
  brush: { x: 0, y: 0, trail: [] },
  message: '',
  messageUntil: 0,
  aiTimer: 0,
  muted: false,
  time: 0,
};

function announce(text) {
  status.textContent = text;
}

function say(text, seconds = 3.2) {
  game.message = text;
  game.messageUntil = game.time + seconds;
  announce(text);
}

function newMatch() {
  game.end = 1;
  game.hammer = YOU;
  game.scores = [0, 0];
  game.endScores = [];
  startEnd();
}

function startEnd() {
  game.stones = [];
  game.thrown = [0, 0];
  game.turn = game.hammer === YOU ? AI : YOU; // hammer throws last
  game.screen = 'aim';
  game.aimAngle = 0;
  game.weight = 0.62;
  game.curl = 1;
  game.brush.trail = [];
  say(
    `End ${game.end} of ${ENDS}. ${TEAM[game.hammer].name} hold${game.hammer === YOU ? '' : 's'} the hammer. ` +
      (game.turn === YOU ? 'Your stone: aim, then Space to deliver.' : 'Granite AI to throw first.'),
    4,
  );
  if (game.turn === AI) beginAiTurn();
}

function liveStones() {
  return game.stones.filter((s) => !s.dead);
}

function deliverySpeed(weight) {
  return 250 + weight * 430; // draw weight to firm takeout weight
}

function deliver(team, angle, weight, curl) {
  const speed = deliverySpeed(weight);
  const stone = {
    x: HACK.x,
    y: HACK.y,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    team,
    spin: curl,
    moving: true,
    dead: false,
    fresh: true,
  };
  game.stones.push(stone);
  game.thrown[team]++;
  game.screen = 'slide';
  game.sweeping = false;
  game.brush.trail = [];
  playSound('slide');
  return stone;
}

function playerDeliver() {
  deliver(YOU, game.aimAngle, game.weight, game.curl);
  say('Stone away — hold mouse or Space to sweep!', 2.4);
}

// --- AI ---------------------------------------------------------------------
// The AI reads the house: if you hold shot stone it plays the takeout,
// if it holds shot it guards or draws another in, otherwise it draws
// to the button with a guard's patience early in the end. Weight is
// solved from the friction, then blurred by a human-sized error.

function shotStone() {
  let best = null;
  for (const s of liveStones()) {
    const d = Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y);
    if (d <= HOUSE.r[0] + STONE_R && (!best || d < best.d)) best = { stone: s, d };
  }
  return best;
}

function aiPlan() {
  const shot = shotStone();
  const thrownTotal = game.thrown[YOU] + game.thrown[AI];
  let tx = HOUSE.x;
  let ty = HOUSE.y + (Math.random() * 56 - 28);
  let extra = 26; // run a little past the target point
  let curl = Math.random() < 0.5 ? -1 : 1;
  if (shot && shot.stone.team === YOU && thrownTotal >= 4) {
    tx = shot.stone.x;
    ty = shot.stone.y;
    extra = 150; // takeout weight: hit and roll out
    curl = tx > HOUSE.x ? -1 : 1;
  } else if (shot && shot.stone.team === AI && game.thrown[AI] < STONES_PER_END - 1) {
    tx = HOUSE.x - 215; // guard in front of the house
    ty = HOUSE.y + (shot.stone.y - HOUSE.y) * 0.5;
    extra = 4;
  } else if (thrownTotal < 3 && Math.random() < 0.45) {
    tx = HOUSE.x - 235;
    ty = HOUSE.y + (Math.random() * 90 - 45);
    extra = 2;
  }
  const dx = tx - HACK.x;
  const dy = ty - HACK.y;
  const dist = Math.hypot(dx, dy) + extra;
  const speed = Math.sqrt(2 * FRICTION * dist);
  const weight = Math.min(1, Math.max(0.05, (speed - 250) / 430));
  // Aim off for the curl the stone will take on the way.
  const bend = curl * 0.028 * (dist / 800);
  const angle = Math.atan2(dy, dx) - bend + (Math.random() - 0.5) * 0.011;
  const wobble = (Math.random() - 0.5) * 0.045;
  return { angle, weight: Math.min(1, Math.max(0.05, weight + wobble)), curl };
}

function beginAiTurn() {
  game.screen = 'ai-think';
  game.aiTimer = 1.15;
}

// --- Physics ----------------------------------------------------------------

function stepPhysics(dt) {
  const moving = liveStones().filter((s) => s.moving);
  for (const s of moving) {
    const speed = Math.hypot(s.vx, s.vy);
    if (speed < 4) {
      s.vx = 0;
      s.vy = 0;
      s.moving = false;
      continue;
    }
    const swept = game.sweeping && s.fresh && s.team === YOU;
    const drag = swept ? FRICTION * 0.52 : FRICTION;
    // Curl: lateral bend grows as the stone slows, like real ice.
    const bendRate = s.spin * (swept ? 5.5 : 13) * Math.min(1, 190 / (speed + 60));
    const px = -s.vy / speed;
    const py = s.vx / speed;
    s.vx += px * bendRate * dt;
    s.vy += py * bendRate * dt;
    const slowed = Math.max(0, speed - drag * dt);
    const scale = slowed / speed;
    s.vx *= scale;
    s.vy *= scale;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    if (swept) {
      game.brush.x = s.x + (s.vx / (speed || 1)) * 44;
      game.brush.y = s.y + (s.vy / (speed || 1)) * 44 + Math.sin(game.time * 26) * 15;
      game.brush.trail.push({ x: game.brush.x, y: game.brush.y, a: 0.55 });
      if (game.brush.trail.length > 90) game.brush.trail.shift();
    }
  }
  // Stone-on-stone: equal masses, lively but not perfect bounce.
  const stones = liveStones();
  for (let i = 0; i < stones.length; i++) {
    for (let j = i + 1; j < stones.length; j++) {
      const a = stones[i];
      const b = stones[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      if (dist === 0 || dist >= STONE_R * 2) continue;
      const nx = dx / dist;
      const ny = dy / dist;
      const overlap = STONE_R * 2 - dist;
      a.x -= (nx * overlap) / 2;
      a.y -= (ny * overlap) / 2;
      b.x += (nx * overlap) / 2;
      b.y += (ny * overlap) / 2;
      const rvx = b.vx - a.vx;
      const rvy = b.vy - a.vy;
      const closing = rvx * nx + rvy * ny;
      if (closing < 0) {
        const impulse = (-(1 + 0.92) * closing) / 2;
        a.vx -= impulse * nx;
        a.vy -= impulse * ny;
        b.vx += impulse * nx;
        b.vy += impulse * ny;
        a.moving = b.moving = true;
        playSound('clack');
      }
    }
  }
  // Out of play: through the back line, over a sideline, or short of
  // the far hog line without touching anything (the fresh stone only).
  for (const s of stones) {
    if (s.x > HOUSE.x + HOUSE.r[0] + 66 || s.y < SHEET.y + STONE_R || s.y > SHEET.y + SHEET.h - STONE_R) {
      s.dead = true;
      s.moving = false;
    }
  }
}

function settleTurn() {
  const fresh = game.stones[game.stones.length - 1];
  if (fresh && !fresh.dead && fresh.x < HOUSE.x - 330 - STONE_R && game.stones.filter((s) => !s.dead).length === 1) {
    fresh.dead = true; // hogged: never crossed the far hog line
    say('Hogged — short of the hog line, stone removed.', 3);
  }
  if (fresh) fresh.fresh = false;
  game.sweeping = false;
  if (game.thrown[YOU] >= STONES_PER_END && game.thrown[AI] >= STONES_PER_END) {
    scoreEnd();
    return;
  }
  game.turn = game.turn === YOU ? AI : YOU;
  if (game.turn === AI) {
    beginAiTurn();
  } else {
    game.screen = 'aim';
    game.aimAngle = 0;
    const shot = shotStone();
    say(
      shot
        ? `${TEAM[shot.stone.team].name} hold${shot.stone.team === YOU ? '' : 's'} shot stone. Your throw.`
        : 'House is open. Your throw — draw one in.',
      3,
    );
  }
}

function scoreEnd() {
  const inHouse = liveStones()
    .map((s) => ({ s, d: Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y) }))
    .filter((e) => e.d <= HOUSE.r[0] + STONE_R)
    .sort((a, b) => a.d - b.d);
  let scorer = -1;
  let points = 0;
  if (inHouse.length > 0) {
    scorer = inHouse[0].s.team;
    for (const e of inHouse) {
      if (e.s.team !== scorer) break;
      points++;
    }
    game.scores[scorer] += points;
  }
  game.endScores.push([scorer === YOU ? points : 0, scorer === AI ? points : 0]);
  game.screen = game.end >= ENDS ? 'over' : 'end-card';
  const text =
    scorer === -1
      ? `End ${game.end}: blank end, no score. Hammer stays with ${TEAM[game.hammer].name}.`
      : `End ${game.end}: ${TEAM[scorer].name} score${scorer === YOU ? '' : 's'} ${points}. ` +
        `Match ${game.scores[YOU]}–${game.scores[AI]}.`;
  say(text, 6);
  if (scorer !== -1) game.hammer = scorer === YOU ? AI : YOU;
  playSound('chime');
}

// --- Sound (tiny WebAudio, only after a user gesture) -----------------------

let audio = null;
function playSound(kind) {
  if (game.muted || shot) return;
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') return;
    const t = audio.currentTime;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.connect(gain).connect(audio.destination);
    if (kind === 'clack') {
      osc.frequency.setValueAtTime(1900, t);
      osc.frequency.exponentialRampToValueAtTime(700, t + 0.07);
      gain.gain.setValueAtTime(0.16, t);
    } else if (kind === 'chime') {
      osc.frequency.setValueAtTime(660, t);
      osc.frequency.setValueAtTime(990, t + 0.12);
      gain.gain.setValueAtTime(0.08, t);
    } else {
      osc.frequency.setValueAtTime(180, t);
      osc.frequency.exponentialRampToValueAtTime(90, t + 0.5);
      gain.gain.setValueAtTime(0.05, t);
    }
    gain.gain.exponentialRampToValueAtTime(0.0001, t + (kind === 'chime' ? 0.45 : 0.55));
    osc.start(t);
    osc.stop(t + 0.6);
  } catch {
    // Sound is decoration; silence is fine.
  }
}

// --- Drawing ----------------------------------------------------------------

function resize() {
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(window.innerWidth * ratio);
  canvas.height = Math.round(window.innerHeight * ratio);
}
window.addEventListener('resize', resize);
resize();

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function text(value, x, y, size, color, align = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

function drawSheet() {
  const grad = ctx.createLinearGradient(SHEET.x, SHEET.y, SHEET.x + SHEET.w, SHEET.y + SHEET.h);
  grad.addColorStop(0, '#e8f2f7');
  grad.addColorStop(0.55, '#d7e9f2');
  grad.addColorStop(1, '#c3dcea');
  ctx.fillStyle = '#0d1622';
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  roundRect(SHEET.x - 10, SHEET.y - 10, SHEET.w + 20, SHEET.h + 20, 26);
  ctx.fillStyle = '#274b63';
  ctx.fill();
  roundRect(SHEET.x, SHEET.y, SHEET.w, SHEET.h, 18);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.clip();
  for (const p of pebbles) {
    ctx.fillStyle = `rgba(90,130,160,${p.a})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Centre line, tee line, hog lines, back line.
  ctx.strokeStyle = 'rgba(70,110,140,0.5)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(SHEET.x, HOUSE.y);
  ctx.lineTo(SHEET.x + SHEET.w, HOUSE.y);
  ctx.moveTo(HOUSE.x, SHEET.y);
  ctx.lineTo(HOUSE.x, SHEET.y + SHEET.h);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(198,47,59,0.75)';
  ctx.lineWidth = 5;
  for (const hx of [HOUSE.x - 330, HACK.x + 250]) {
    ctx.beginPath();
    ctx.moveTo(hx, SHEET.y + 8);
    ctx.lineTo(hx, SHEET.y + SHEET.h - 8);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(70,110,140,0.65)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(HOUSE.x + HOUSE.r[0] + 66, SHEET.y + 8);
  ctx.lineTo(HOUSE.x + HOUSE.r[0] + 66, SHEET.y + SHEET.h - 8);
  ctx.stroke();
  // The house: blue, white, red, button.
  const rings = ['#2e6fb7', '#f4f9fc', '#c62f3b', '#f4f9fc'];
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = rings[i];
    ctx.beginPath();
    ctx.arc(HOUSE.x, HOUSE.y, HOUSE.r[i], 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(40,70,100,0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.fillStyle = '#20303f';
  ctx.beginPath();
  ctx.arc(HOUSE.x, HOUSE.y, 4, 0, Math.PI * 2);
  ctx.fill();
  // Hack.
  ctx.fillStyle = '#33475c';
  roundRect(HACK.x - 26, HACK.y - 7, 34, 14, 5);
  ctx.fill();
  ctx.restore();
}

function drawBrushTrail() {
  for (const p of game.brush.trail) {
    ctx.fillStyle = `rgba(255,255,255,${p.a * 0.5})`;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, 26, 9, 0.2, 0, Math.PI * 2);
    ctx.fill();
  }
  if (game.sweeping || shot === 'slide') {
    const { x, y } = game.brush;
    ctx.strokeStyle = '#8a5a2b';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x - 34, y - 40);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.fillStyle = '#e8b13c';
    roundRect(x - 30, y - 8, 60, 16, 7);
    ctx.fill();
    ctx.fillStyle = '#33475c';
    roundRect(x - 30, y + 4, 60, 6, 3);
    ctx.fill();
    text('SWEEP!', x, y - 58, 19, '#7e1a24', 'center', 800);
  }
}

function drawStone(s) {
  ctx.fillStyle = 'rgba(30,50,70,0.28)';
  ctx.beginPath();
  ctx.ellipse(s.x + 4, s.y + 6, STONE_R, STONE_R * 0.82, 0, 0, Math.PI * 2);
  ctx.fill();
  const body = ctx.createRadialGradient(s.x - 6, s.y - 7, 3, s.x, s.y, STONE_R);
  body.addColorStop(0, '#9fb2c0');
  body.addColorStop(0.55, '#64798a');
  body.addColorStop(1, '#3d4f5f');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(s.x, s.y, STONE_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,35,50,0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // Coloured handle, turned by the stone's spin.
  const team = TEAM[s.team];
  ctx.fillStyle = team.color;
  ctx.beginPath();
  ctx.arc(s.x, s.y, 10.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = team.dark;
  ctx.stroke();
  const a = game.time * (s.moving ? 1.6 * s.spin : 0) + s.x * 0.01;
  ctx.strokeStyle = team.light;
  ctx.lineWidth = 4.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(s.x - Math.cos(a) * 7, s.y - Math.sin(a) * 7);
  ctx.lineTo(s.x + Math.cos(a) * 7, s.y + Math.sin(a) * 7);
  ctx.stroke();
  ctx.lineCap = 'butt';
}

function drawAim() {
  if (game.screen !== 'aim' || game.turn !== YOU) return;
  // Preview the line the stone will curl along.
  let x = HACK.x;
  let y = HACK.y;
  let vx = Math.cos(game.aimAngle) * deliverySpeed(game.weight);
  let vy = Math.sin(game.aimAngle) * deliverySpeed(game.weight);
  ctx.fillStyle = 'rgba(126,26,36,0.75)';
  for (let i = 0; i < 240; i++) {
    const speed = Math.hypot(vx, vy);
    if (speed < 8) break;
    const bend = game.curl * 13 * Math.min(1, 190 / (speed + 60));
    vx += (-vy / speed) * bend * (1 / 30);
    vy += (vx / speed) * bend * (1 / 30);
    const scale = Math.max(0, speed - FRICTION / 30) / speed;
    vx *= scale;
    vy *= scale;
    x += vx / 30;
    y += vy / 30;
    if (i % 7 === 0) {
      ctx.beginPath();
      ctx.arc(x, y, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
    if (x > SHEET.x + SHEET.w) break;
  }
  drawStone({ x: HACK.x, y: HACK.y, team: YOU, spin: game.curl, moving: false });
  // Weight meter and curl choice, clear of the pips and message.
  const mx = 948;
  const my = 640;
  text('WEIGHT', mx, my - 2, 13, '#9fc3d9', 'left', 700);
  text(game.weight > 0.82 ? 'takeout' : game.weight > 0.55 ? 'draw' : 'guard', mx + 268, my - 2, 15, '#d7e9f2', 'right');
  roundRect(mx, my + 10, 268, 14, 7);
  ctx.fillStyle = '#1c2f42';
  ctx.fill();
  roundRect(mx, my + 10, 268 * game.weight, 14, 7);
  ctx.fillStyle = game.weight > 0.82 ? '#e5534b' : '#e8b13c';
  ctx.fill();
  text(
    `CURL ${game.curl > 0 ? '↷ out-turn (D)' : '↶ in-turn (A)'}`,
    mx,
    my + 42,
    15,
    '#d7e9f2',
  );
}

function drawHud() {
  roundRect(64, 18, 1152, 62, 16);
  ctx.fillStyle = 'rgba(16,30,45,0.92)';
  ctx.fill();
  text('GRANITE HOUSE', 92, 50, 27, '#f4f9fc', 'left', 800);
  text(`END ${Math.min(game.end, ENDS)} / ${ENDS}`, 356, 50, 21, '#9fc3d9', 'left', 700);
  const hammerTeam = TEAM[game.hammer];
  text(`🔨 Hammer: ${hammerTeam.name}`, 500, 50, 21, hammerTeam.light, 'left', 700);
  text(
    `YOU ${game.scores[YOU]}  —  ${game.scores[AI]} GRANITE AI`,
    1188,
    50,
    25,
    '#f4f9fc',
    'right',
    800,
  );
  // Stones remaining, as pips under each name.
  for (let team = 0; team < 2; team++) {
    const left = STONES_PER_END - game.thrown[team];
    for (let i = 0; i < STONES_PER_END; i++) {
      ctx.fillStyle = i < left ? TEAM[team].color : 'rgba(255,255,255,0.18)';
      ctx.beginPath();
      ctx.arc(96 + i * 22, 648 + team * 30, 8, 0, Math.PI * 2);
      ctx.fill();
    }
    text(team === YOU ? 'you' : 'ai', 286, 648 + team * 30, 15, '#9fc3d9');
  }
  if (game.message && game.time < game.messageUntil) {
    roundRect(330, 636, 590, 52, 12);
    ctx.fillStyle = 'rgba(16,30,45,0.88)';
    ctx.fill();
    text(game.message, 625, 662, 17, '#f4f9fc', 'center', 600);
  } else if (game.screen === 'aim') {
    text('Mouse aim · W/S weight · A/D curl', 625, 650, 16, '#9fc3d9', 'center');
    text('Space/click deliver · hold to sweep · M mute', 625, 676, 16, '#9fc3d9', 'center');
  }
}

function drawPanel(title, lines, footer) {
  ctx.fillStyle = 'rgba(8,16,26,0.62)';
  ctx.fillRect(0, 0, W, H);
  roundRect(330, 150, 620, 420, 24);
  ctx.fillStyle = 'rgba(16,30,45,0.96)';
  ctx.fill();
  ctx.strokeStyle = '#2e6fb7';
  ctx.lineWidth = 3;
  ctx.stroke();
  text(title, 640, 215, 46, '#f4f9fc', 'center', 800);
  lines.forEach((line, i) => text(line, 640, 285 + i * 40, 22, '#cfe4f0', 'center'));
  text(footer, 640, 520, 21, '#e8b13c', 'center', 700);
}

function draw() {
  const scale = Math.min(canvas.width / W, canvas.height / H);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0d1622';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, (canvas.width - W * scale) / 2, (canvas.height - H * scale) / 2);
  if (shot === 'house') {
    // A closer look at the house for the third screenshot.
    ctx.translate(640, 360);
    ctx.scale(1.55, 1.55);
    ctx.translate(-930, -360);
  }
  drawSheet();
  drawBrushTrail();
  drawAim();
  for (const s of liveStones()) drawStone(s);
  if (shot !== 'house') drawHud();
  else {
    // Coordinates are in the zoomed house view's space.
    roundRect(758, 140, 344, 36, 10);
    ctx.fillStyle = 'rgba(16,30,45,0.9)';
    ctx.fill();
    text(`END ${game.end} · 🔨 ${TEAM[game.hammer].name} · YOU ${game.scores[YOU]}–${game.scores[AI]} AI`, 930, 158, 14, '#f4f9fc', 'center', 700);
  }
  if (game.screen === 'title') {
    drawPanel('🥌 GRANITE HOUSE', [
      'Four ends against the Granite AI, eight stones each.',
      'Aim with the mouse, set weight and curl, deliver,',
      'then sweep your stone home. Nearest the button scores.',
      'Hammer throws last — steal an end and it changes hands.',
    ], 'Click or press Space to play');
  } else if (game.screen === 'end-card') {
    const rows = game.endScores.map((e, i) => `End ${i + 1}:   You ${e[YOU]}   ·   Granite AI ${e[AI]}`);
    drawPanel(`END ${game.end} DONE`, [...rows, `Match: You ${game.scores[YOU]} — ${game.scores[AI]} Granite AI`], 'Click or press Space for the next end');
  } else if (game.screen === 'over') {
    const verdict =
      game.scores[YOU] > game.scores[AI]
        ? 'You take the match. The house is yours. 🏆'
        : game.scores[YOU] < game.scores[AI]
          ? 'Granite AI takes the match. Run it back?'
          : 'Dead level — honours shared on the sheet.';
    const rows = game.endScores.map((e, i) => `End ${i + 1}:   You ${e[YOU]}   ·   Granite AI ${e[AI]}`);
    drawPanel('MATCH OVER', [...rows, verdict], 'Click or press Space to play again');
  }
}

// --- Input ------------------------------------------------------------------

const keys = new Set();
let pointerDown = false;

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / W, rect.height / H);
  return {
    x: (event.clientX - rect.left - (rect.width - W * scale) / 2) / scale,
    y: (event.clientY - rect.top - (rect.height - H * scale) / 2) / scale,
  };
}

canvas.addEventListener('pointermove', (event) => {
  if (game.screen !== 'aim' || game.turn !== YOU) return;
  const p = canvasPoint(event);
  const angle = Math.atan2(p.y - HACK.y, Math.max(60, p.x - HACK.x));
  game.aimAngle = Math.max(-0.32, Math.min(0.32, angle));
});
canvas.addEventListener('pointerdown', () => {
  pointerDown = true;
  pressConfirm();
});
window.addEventListener('pointerup', () => {
  pointerDown = false;
});
canvas.addEventListener('wheel', (event) => {
  if (game.screen === 'aim') {
    game.weight = Math.max(0.05, Math.min(1, game.weight - Math.sign(event.deltaY) * 0.03));
    event.preventDefault();
  }
}, { passive: false });

function pressConfirm() {
  if (audio && audio.state === 'suspended') audio.resume();
  if (game.screen === 'title' || game.screen === 'over') newMatch();
  else if (game.screen === 'end-card') {
    game.end++;
    startEnd();
  } else if (game.screen === 'aim' && game.turn === YOU) playerDeliver();
}

window.addEventListener('keydown', (event) => {
  keys.add(event.code);
  if (event.code === 'KeyM') game.muted = !game.muted;
  if (event.code === 'KeyA' || event.code === 'ArrowLeft') game.curl = -1;
  if (event.code === 'KeyD' || event.code === 'ArrowRight') game.curl = 1;
  if ((event.code === 'Space' || event.code === 'Enter') && !event.repeat) {
    if (game.screen !== 'slide') pressConfirm();
    event.preventDefault();
  }
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => {
  keys.clear();
  pointerDown = false;
});

// --- Screenshot scenes --------------------------------------------------------
// A real mid-game position, staged through the same state the game
// plays with: both teams in and around the house, a brush trail on
// the ice, and end, hammer and score on the HUD.

function stageShot(name) {
  game.end = 3;
  game.hammer = YOU;
  game.scores = [4, 3];
  game.endScores = [[2, 0], [0, 3], [2, 0]];
  game.thrown = [5, 6];
  game.turn = YOU;
  const place = (x, y, team) => game.stones.push({
    x, y, vx: 0, vy: 0, team, spin: 1, moving: false, dead: false, fresh: false,
  });
  place(HOUSE.x - 12, HOUSE.y - 20, YOU); // shot stone, biting the button
  place(HOUSE.x + 38, HOUSE.y + 30, AI);
  place(HOUSE.x - 64, HOUSE.y + 52, YOU);
  place(HOUSE.x + 84, HOUSE.y - 58, AI);
  place(HOUSE.x - 205, HOUSE.y - 34, AI); // guard
  place(HOUSE.x - 168, HOUSE.y + 88, YOU);
  place(HOUSE.x + 120, HOUSE.y + 96, YOU);
  // The polished brush trail of the last swept stone.
  for (let i = 0; i < 46; i++) {
    const t = i / 45;
    game.brush.trail.push({
      x: 430 + t * 470,
      y: 318 + Math.sin(t * 5.2) * 26 + t * 24,
      a: 0.18 + t * 0.4,
    });
  }
  if (name === 'slide') {
    game.screen = 'slide';
    game.sweeping = true;
    const stone = { x: 742, y: 344, vx: 210, vy: 6, team: YOU, spin: 1, moving: true, dead: false, fresh: true };
    game.stones.push(stone);
    game.brush.x = 792;
    game.brush.y = 330;
    say('Sweeping! The stone runs farther and holds its line.', 99);
  } else if (name === 'score') {
    game.screen = 'end-card';
    game.thrown = [8, 8];
    say('End 3: You score 2. Match 4–3.', 99);
  } else {
    game.screen = 'aim';
    game.aimAngle = -0.035;
    game.weight = 0.66;
    game.curl = 1;
    say('End 3, hammer yours: draw around the guard to sit shot.', 99);
  }
}

// --- Main loop ---------------------------------------------------------------

if (shot) {
  stageShot(shot);
  let painted = 0;
  const paint = () => {
    draw();
    painted++;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  };
  requestAnimationFrame(paint);
} else {
  let last = performance.now();
  let accumulator = 0;
  const frame = (now) => {
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    game.time += dt;
    if (game.screen === 'aim' && game.turn === YOU) {
      if (keys.has('KeyW') || keys.has('ArrowUp')) game.weight = Math.min(1, game.weight + dt * 0.35);
      if (keys.has('KeyS') || keys.has('ArrowDown')) game.weight = Math.max(0.05, game.weight - dt * 0.35);
    }
    if (game.screen === 'ai-think') {
      game.aiTimer -= dt;
      if (game.aiTimer <= 0) {
        const plan = aiPlan();
        deliver(AI, plan.angle, plan.weight, plan.curl);
        say('Granite AI delivers…', 2);
      }
    }
    if (game.screen === 'slide') {
      game.sweeping = pointerDown || keys.has('Space');
      accumulator += dt;
      while (accumulator >= 1 / 120) {
        stepPhysics(1 / 120);
        accumulator -= 1 / 120;
      }
      for (const p of game.brush.trail) p.a *= 0.995;
      if (!liveStones().some((s) => s.moving)) settleTurn();
    }
    draw();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
