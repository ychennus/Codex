const canvas = document.getElementById('world');
const ctx = canvas.getContext('2d');
const statsEl = document.getElementById('stats');

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rand = (a, b) => a + Math.random() * (b - a);
const chancePerSecond = (probPerSec, dt) => Math.random() < probPerSec * dt;

class Vec2 {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  clone() { return new Vec2(this.x, this.y); }
  add(v) { this.x += v.x; this.y += v.y; return this; }
  sub(v) { this.x -= v.x; this.y -= v.y; return this; }
  mul(s) { this.x *= s; this.y *= s; return this; }
  div(s) { this.x /= s; this.y /= s; return this; }
  mag() { return Math.hypot(this.x, this.y); }
  magSq() { return this.x * this.x + this.y * this.y; }
  norm() { const m = this.mag() || 1; this.x /= m; this.y /= m; return this; }
  setMag(m) { return this.norm().mul(m); }
  limit(m) { if (this.magSq() > m * m) this.setMag(m); return this; }
  static add(a, b) { return new Vec2(a.x + b.x, a.y + b.y); }
  static sub(a, b) { return new Vec2(a.x - b.x, a.y - b.y); }
  static dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  static fromAngle(t) { return new Vec2(Math.cos(t), Math.sin(t)); }
}

class UniformGrid {
  constructor(width, height, cell = 45) {
    this.w = width; this.h = height; this.cell = cell;
    this.cols = Math.ceil(width / cell); this.rows = Math.ceil(height / cell);
    this.cells = new Map();
  }
  clear() { this.cells.clear(); }
  _key(cx, cy) { return `${cx},${cy}`; }
  insert(ent) {
    const cx = clamp(Math.floor(ent.pos.x / this.cell), 0, this.cols - 1);
    const cy = clamp(Math.floor(ent.pos.y / this.cell), 0, this.rows - 1);
    const key = this._key(cx, cy);
    let arr = this.cells.get(key);
    if (!arr) this.cells.set(key, (arr = []));
    arr.push(ent);
  }
  query(pos, radius, type = null) {
    const out = [];
    const minX = clamp(Math.floor((pos.x - radius) / this.cell), 0, this.cols - 1);
    const maxX = clamp(Math.floor((pos.x + radius) / this.cell), 0, this.cols - 1);
    const minY = clamp(Math.floor((pos.y - radius) / this.cell), 0, this.rows - 1);
    const maxY = clamp(Math.floor((pos.y + radius) / this.cell), 0, this.rows - 1);
    const r2 = radius * radius;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const list = this.cells.get(this._key(x, y));
        if (!list) continue;
        for (const ent of list) {
          if (type && ent.kind !== type) continue;
          const dx = ent.pos.x - pos.x;
          const dy = ent.pos.y - pos.y;
          if (dx * dx + dy * dy <= r2) out.push(ent);
        }
      }
    }
    return out;
  }
  draw(ctx) {
    ctx.strokeStyle = 'rgba(130,160,220,0.18)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= this.cols; x++) {
      ctx.beginPath();
      ctx.moveTo(x * this.cell, 0);
      ctx.lineTo(x * this.cell, this.h);
      ctx.stroke();
    }
    for (let y = 0; y <= this.rows; y++) {
      ctx.beginPath();
      ctx.moveTo(0, y * this.cell);
      ctx.lineTo(this.w, y * this.cell);
      ctx.stroke();
    }
  }
}

const DNA_RANGES = {
  size: [0.6, 1.6], maxSpeed: [1.0, 4.5], agility: [0.6, 1.6], perception: [30, 140],
  foodWeight: [0.1, 2.2], fearWeight: [0.1, 2.6], huntWeight: [0.1, 2.4]
};
function randomDNA(kind = 'herbivore') {
  const d = {};
  for (const [k, [a, b]] of Object.entries(DNA_RANGES)) d[k] = rand(a, b);
  // Predator tuning: bias to larger sensing radius so hunts are less myopic.
  if (kind === 'predator') d.perception = rand(90, DNA_RANGES.perception[1]);
  return d;
}
function mutateDNA(parent) {
  const c = { ...parent };
  for (const [k, [a, b]] of Object.entries(DNA_RANGES)) {
    if (Math.random() < 0.1) c[k] = clamp(c[k] * rand(0.9, 1.1), a, b);
  }
  return c;
}

let idGen = 0;
class Entity {
  constructor(kind, dna, x, y) {
    this.id = idGen++;
    this.kind = kind;
    this.dna = dna;
    this.pos = new Vec2(x, y);
    this.vel = Vec2.fromAngle(rand(0, TAU)).mul(rand(0.2, 1.1));
    this.acc = new Vec2();
    this.wanderTheta = rand(0, TAU);
    this.lastBirth = -100;

    this.size = dna.size;
    this.mass = Math.max(0.3, this.size ** 3);
    this.maxSpeed = dna.maxSpeed;
    this.maxForce = this.mass * 0.06 * dna.agility;
    this.perception = dna.perception;
    this.Emax = 80 * this.mass;
    this.energy = this.Emax * rand(0.35, 0.9);
    this.state = 'wander';
  }
  alive() { return this.energy > 0; }
  applyForce(v) { this.acc.add(v.clone().limit(this.maxForce)); }

  seek(target, arrive = false) {
    const desired = Vec2.sub(target, this.pos);
    const d = desired.mag();
    if (d < 1e-6) return new Vec2();
    let speed = this.maxSpeed;
    if (arrive) speed = d < 65 ? (this.maxSpeed * (d / 65)) : this.maxSpeed;
    desired.setMag(speed);
    return desired.sub(this.vel).limit(this.maxForce);
  }
  flee(target) {
    const desired = Vec2.sub(this.pos, target);
    if (desired.magSq() < 1e-6) return new Vec2();
    return desired.setMag(this.maxSpeed).sub(this.vel).limit(this.maxForce);
  }
  wander() {
    const circleDistance = 22;
    const circleRadius = 18;
    this.wanderTheta += rand(-0.33, 0.33);
    const forward = this.vel.clone();
    if (forward.magSq() < 0.01) forward.x = 1;
    forward.setMag(circleDistance);
    const center = Vec2.add(this.pos, forward);
    const offset = Vec2.fromAngle(this.wanderTheta).mul(circleRadius);
    return this.seek(Vec2.add(center, offset), false).mul(0.7);
  }

  updatePhysics(dt, world) {
    this.vel.add(this.acc).limit(this.maxSpeed);
    this.pos.add(this.vel.clone().mul(60 * dt));
    this.acc.mul(0);

    if (this.pos.x < 0) this.pos.x += world.w;
    if (this.pos.x > world.w) this.pos.x -= world.w;
    if (this.pos.y < 0) this.pos.y += world.h;
    if (this.pos.y > world.h) this.pos.y -= world.h;

    const drain = (0.0025 * this.mass * this.vel.magSq()) + (0.0008 * this.perception) + 0.02;
    this.energy -= drain;
  }

  canReproduce(t) {
    return this.energy > 0.7 * this.Emax && (t - this.lastBirth) >= 5;
  }
}

class World {
  constructor() {
    this.w = canvas.width;
    this.h = canvas.height;
    this.food = [];
    this.herbivores = [];
    this.predators = [];

    this.modeOptimized = true;
    this.showPerception = false;
    this.showBehavior = true;
    this.showGrid = false;
    this.showChart = true;

    this.grid = new UniformGrid(this.w, this.h, 48);
    this.time = 0;
    this.fps = 0;
    this.benchPhase = 'warmup';
    this.benchWarmup = 30;
    this.benchDuration = 60;
    this.benchData = [];
    this.trend = [];
    this.daySeason = 0;

    this.reset();
  }

  reset() {
    this.food.length = this.herbivores.length = this.predators.length = 0;
    for (let i = 0; i < 520; i++) this.food.push(this.makeFood());
    for (let i = 0; i < 220; i++) this.herbivores.push(new Entity('herbivore', randomDNA('herbivore'), rand(0, this.w), rand(0, this.h)));
    for (let i = 0; i < 70; i++) this.predators.push(new Entity('predator', randomDNA('predator'), rand(0, this.w), rand(0, this.h)));
    this.time = 0;
    this.benchData = [];
    this.trend = [];
    this.benchPhase = 'warmup';
  }

  makeFood() {
    return { kind: 'food', pos: new Vec2(rand(0, this.w), rand(0, this.h)), energy: 25, id: idGen++ };
  }

  getNeighbors(entity, r, kind) {
    if (this.modeOptimized) return this.grid.query(entity.pos, r, kind).filter((e) => e.id !== entity.id);
    const arr = kind === 'food' ? this.food : (kind === 'herbivore' ? this.herbivores : this.predators);
    const r2 = r * r;
    return arr.filter((o) => o.id !== entity.id && Vec2.sub(o.pos, entity.pos).magSq() <= r2);
  }

  chooseClosest(me, list) {
    let best = null, bd = Infinity;
    for (const o of list) {
      const d = Vec2.dist(me.pos, o.pos);
      if (d < bd) { bd = d; best = o; }
    }
    return [best, bd];
  }

  step(dt) {
    this.time += dt;
    this.daySeason += dt;

    if (this.modeOptimized) {
      this.grid.clear();
      for (const f of this.food) this.grid.insert(f);
      for (const h of this.herbivores) this.grid.insert(h);
      for (const p of this.predators) this.grid.insert(p);
    }

    const newbornHerb = [];
    const newbornPred = [];

    for (const h of this.herbivores) {
      const nearbyFood = this.getNeighbors(h, h.perception, 'food');
      const nearbyPred = this.getNeighbors(h, h.perception, 'predator');
      const [foodTarget, fd] = this.chooseClosest(h, nearbyFood);
      const [threat, td] = this.chooseClosest(h, nearbyPred);

      const wander = h.wander();
      const seekFood = foodTarget ? h.seek(foodTarget.pos, true) : new Vec2();
      const flee = threat ? h.flee(threat.pos) : new Vec2();

      const fearScalar = threat ? clamp(1 - td / h.perception, 0, 1) : 0;
      h.applyForce(wander.mul(0.6));
      h.applyForce(seekFood.mul(h.dna.foodWeight));
      h.applyForce(flee.mul(h.dna.fearWeight * (0.35 + 1.6 * fearScalar)));
      h.state = threat && fearScalar > 0.45 ? 'flee' : (foodTarget ? 'seekFood' : 'wander');

      if (foodTarget && fd <= 6 * h.size) {
        h.energy = Math.min(h.Emax, h.energy + 25);
        foodTarget.energy = 0;
      }

      if (h.canReproduce(this.time) && chancePerSecond(0.08, dt)) {
        const birthEnergy = 0.35 * h.Emax;
        h.energy -= birthEnergy;
        h.lastBirth = this.time;
        const baby = new Entity('herbivore', mutateDNA(h.dna), h.pos.x + rand(-8, 8), h.pos.y + rand(-8, 8));
        baby.energy = birthEnergy;
        newbornHerb.push(baby);
      }

      h.updatePhysics(dt, this);
    }

    for (const p of this.predators) {
      const nearbyPrey = this.getNeighbors(p, p.perception, 'herbivore');
      const [prey, pd] = this.chooseClosest(p, nearbyPrey);
      const wander = p.wander();
      const hunt = prey ? p.seek(prey.pos, true) : new Vec2();

      p.applyForce(wander.mul(0.45));
      p.applyForce(hunt.mul(p.dna.huntWeight));
      p.state = prey ? 'hunt' : 'wander';

      if (prey && pd <= 7 * p.size && p.size >= prey.size * 0.85 && prey.alive()) {
        prey.energy = 0;
        p.energy = Math.min(p.Emax, p.energy + (50 + 20 * prey.mass));
      }

      if (p.canReproduce(this.time) && chancePerSecond(0.08, dt)) {
        const birthEnergy = 0.35 * p.Emax;
        p.energy -= birthEnergy;
        p.lastBirth = this.time;
        const baby = new Entity('predator', mutateDNA(p.dna), p.pos.x + rand(-8, 8), p.pos.y + rand(-8, 8));
        baby.energy = birthEnergy;
        newbornPred.push(baby);
      }

      p.updatePhysics(dt, this);
    }

    this.food = this.food.filter((f) => f.energy > 0);
    this.herbivores = this.herbivores.filter((h) => h.alive());
    this.predators = this.predators.filter((p) => p.alive());
    this.herbivores.push(...newbornHerb);
    this.predators.push(...newbornPred);

    // Extension: seasonal productivity (sin wave), affects food spawn rate.
    const productivity = 0.7 + 0.8 * (0.5 + 0.5 * Math.sin(this.daySeason * 0.1));
    const spawnPerSec = 16 * productivity;
    if (chancePerSecond(spawnPerSec, dt)) this.food.push(this.makeFood());

    // sample trends every 6 seconds for 10 minute chart window
    if (Math.floor(this.time * 10) % 60 === 0 && (this.trend.length === 0 || this.time - this.trend[this.trend.length - 1].t > 5.5)) {
      const pop = [...this.herbivores, ...this.predators];
      const avgSize = pop.length ? pop.reduce((a, e) => a + e.size, 0) / pop.length : 0;
      const avgSpeed = pop.length ? pop.reduce((a, e) => a + e.maxSpeed, 0) / pop.length : 0;
      this.trend.push({ t: this.time, avgSize, avgSpeed });
      if (this.trend.length > 100) this.trend.shift();
    }
  }

  drawEntity(e) {
    const angle = Math.atan2(e.vel.y, e.vel.x);
    const baseColor = e.kind === 'herbivore' ? '#7ce38b' : '#ff7a7a';
    const stateColor = { wander: '#8da2b8', seekFood: '#95f970', flee: '#ffd166', hunt: '#ff5d73' }[e.state] || baseColor;
    ctx.fillStyle = this.showBehavior ? stateColor : baseColor;
    ctx.save();
    ctx.translate(e.pos.x, e.pos.y);
    ctx.rotate(angle);
    const scale = 4.8 * e.size;
    ctx.beginPath();
    ctx.moveTo(scale * 1.4, 0);
    ctx.lineTo(-scale, scale * 0.65);
    ctx.lineTo(-scale, -scale * 0.65);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    if (this.showPerception) {
      ctx.strokeStyle = e.kind === 'predator' ? 'rgba(255,120,120,0.16)' : 'rgba(124,227,139,0.14)';
      ctx.beginPath();
      ctx.arc(e.pos.x, e.pos.y, e.perception, 0, TAU);
      ctx.stroke();
    }
  }

  drawChart() {
    if (!this.showChart || this.trend.length < 2) return;
    const x = this.w - 320, y = this.h - 170, w = 300, h = 150;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(170,190,230,0.35)';
    ctx.strokeRect(x, y, w, h);

    const t0 = this.trend[0].t;
    const t1 = this.trend[this.trend.length - 1].t;
    const sVals = this.trend.map((d) => d.avgSize);
    const vVals = this.trend.map((d) => d.avgSpeed);
    const sMin = Math.min(...sVals), sMax = Math.max(...sVals);
    const vMin = Math.min(...vVals), vMax = Math.max(...vVals);

    const drawLine = (vals, min, max, color) => {
      ctx.strokeStyle = color;
      ctx.beginPath();
      this.trend.forEach((d, i) => {
        const tx = x + 8 + ((d.t - t0) / Math.max(1, t1 - t0)) * (w - 16);
        const ty = y + h - 8 - ((vals[i] - min) / Math.max(0.0001, max - min)) * (h - 16);
        if (i === 0) ctx.moveTo(tx, ty); else ctx.lineTo(tx, ty);
      });
      ctx.stroke();
    };
    drawLine(sVals, sMin, sMax, '#8bf7a1');
    drawLine(vVals, vMin, vMax, '#80b8ff');

    ctx.fillStyle = '#dbe8ff';
    ctx.font = '12px system-ui';
    ctx.fillText('Trend (10 min window): size=green speed=blue', x + 8, y + 14);
  }

  render() {
    ctx.clearRect(0, 0, this.w, this.h);

    for (const f of this.food) {
      ctx.fillStyle = '#f5f089';
      ctx.beginPath();
      ctx.arc(f.pos.x, f.pos.y, 2.1, 0, TAU);
      ctx.fill();
    }

    for (const h of this.herbivores) this.drawEntity(h);
    for (const p of this.predators) this.drawEntity(p);
    if (this.showGrid && this.modeOptimized) this.grid.draw(ctx);
    this.drawChart();
  }

  updateHUD() {
    const all = [...this.herbivores, ...this.predators];
    const avg = (k) => all.length ? (all.reduce((a, e) => a + e.dna[k], 0) / all.length).toFixed(2) : '0.00';
    const fpsAvg = this.benchData.length ? (this.benchData.reduce((a, b) => a + b, 0) / this.benchData.length).toFixed(1) : '--';
    statsEl.textContent =
`Mode: ${this.modeOptimized ? 'Optimized (Uniform Grid)' : 'Naive O(n²)'} | FPS: ${this.fps.toFixed(1)} | Benchmark: ${this.benchPhase} avg=${fpsAvg}
Entities: Food ${this.food.length} | Herbivores ${this.herbivores.length} | Predators ${this.predators.length} | Total ${this.food.length + this.herbivores.length + this.predators.length}
DNA Averages => size ${avg('size')} speed ${avg('maxSpeed')} agility ${avg('agility')} perception ${avg('perception')} foodW ${avg('foodWeight')} fearW ${avg('fearWeight')} huntW ${avg('huntWeight')}
Extension: Seasonal food productivity=${(0.7 + 0.8 * (0.5 + 0.5 * Math.sin(this.daySeason * 0.1))).toFixed(2)}`;
  }

  benchmarkTick(fps) {
    if (this.time < this.benchWarmup) {
      this.benchPhase = `warmup (${(this.benchWarmup - this.time).toFixed(0)}s)`;
      return;
    }
    if (this.time < this.benchWarmup + this.benchDuration) {
      this.benchPhase = `measuring (${(this.benchWarmup + this.benchDuration - this.time).toFixed(0)}s)`;
      this.benchData.push(fps);
      return;
    }
    this.benchPhase = 'complete';
  }
}

const world = new World();
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'm') world.modeOptimized = !world.modeOptimized;
  if (e.key.toLowerCase() === 'r') world.reset();
  if (e.key.toLowerCase() === 'p') world.showPerception = !world.showPerception;
  if (e.key.toLowerCase() === 'b') world.showBehavior = !world.showBehavior;
  if (e.key.toLowerCase() === 'g') world.showGrid = !world.showGrid;
  if (e.key.toLowerCase() === 'c') world.showChart = !world.showChart;
});

let last = performance.now();
let fpsSmooth = 60;
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  const fps = 1 / Math.max(dt, 1e-6);
  fpsSmooth = fpsSmooth * 0.92 + fps * 0.08;
  world.fps = fpsSmooth;
  world.benchmarkTick(fpsSmooth);
  world.step(dt);
  world.render();
  world.updateHUD();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
