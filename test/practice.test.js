// 実行: node test/practice.test.js
const assert = require('assert');
const L = require('../lethal.js');
const P = require('../practice.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}

const SETTINGS = [
  { oppDon: 0, blockers: 'none', leaderPower: 5000 },
  { oppDon: 2, blockers: 'yes', leaderPower: 6000 },
  { oppDon: 'random', blockers: 'random', leaderPower: 'random' },
  { oppDon: 1, blockers: 'none', leaderPower: 7000 },
];

test('同じシードなら同じ問題', () => {
  for (const kind of ['attack', 'defense']) {
    const a = P.generateProblem(kind, SETTINGS[2], L.makeRng(5));
    const b = P.generateProblem(kind, SETTINGS[2], L.makeRng(5));
    assert.deepStrictEqual(JSON.stringify(a), JSON.stringify(b));
  }
});

test('アタック側: 指定した条件が守られ、品質条件を満たす（シード30個）', () => {
  for (let s = 0; s < 30; s++) {
    const st = SETTINGS[s % SETTINGS.length];
    const p = P.generateProblem('attack', st, L.makeRng(1000 + s));
    if (st.oppDon !== 'random') assert.strictEqual(p.opp.activeDon, st.oppDon);
    if (st.blockers === 'none') assert.strictEqual(p.opp.blockers, 0);
    if (st.blockers === 'yes') assert.ok(p.opp.blockers >= 1);
    if (st.leaderPower !== 'random') assert.strictEqual(p.opp.leaderPower, st.leaderPower);
    assert.ok(p.attackers.length >= 2 && p.attackers.length <= 6);
    assert.ok(p.attackers[0].leader);
    assert.ok(p.don >= 3 && p.don <= 10);
    assert.ok(p.best.rate >= 0.2, String(p.best.rate));
    assert.deepStrictEqual(p.deck, P.DECK);
    // 最善解をそのまま答えると満点で、成功率は問題作成時と同じ
    const r = P.scoreAttack(p, p.best.dons, p.best.order);
    assert.strictEqual(r.score, 100, JSON.stringify(p));
    assert.strictEqual(r.mine.rate, p.best.rate);
    // 確定なら成功率100%
    if (r.best.guaranteed) assert.strictEqual(r.best.rate, 1);
  }
});

// 手作りのアタック側問題（solveUnknown で最善解を求める）
function attackProblem(attackers, don, opp, seed) {
  const gen = L.solveUnknown(attackers, don, opp, P.DECK, null, { seed, n1: 150, n2: 1000, top: 10 });
  let x; while (!(x = gen.next()).done);
  const best = x.value[0];
  return { kind: 'attack', attackers, don, opp, deck: Object.assign({}, P.DECK), seed,
    best: { dons: best.dons, order: best.unknown.bestSeq.map((a) => a.index), rate: best.unknown.rate } };
}

test('アタック側: 悪い答えは点数が下がる', () => {
  const attackers = [{ name: 'リーダー', power: 5000, leader: true }, { name: 'A', power: 5000 }, { name: 'B', power: 5000 }];
  const opp = { leaderPower: 5000, life: 1, blockers: 0, activeDon: 0, events: 0, hand: 4 };
  const p = attackProblem(attackers, 6, opp, 42);
  const good = P.scoreAttack(p, p.best.dons, p.best.order);
  assert.strictEqual(good.score, 100);
  const bad = P.scoreAttack(p, [6, 0, 0], [1, 2, 0]); // リーダーに全部
  assert.ok(bad.score < 60, String(bad.score));
  assert.ok(bad.mine.rate < good.best.rate);
  // ドン!!を使わない（5000×3、それぞれ+1000で止まる）も低い
  assert.ok(P.scoreAttack(p, [0, 0, 0], [0, 1, 2]).score < good.score);
});

test('アタック側: 確定する答えは成功率100%、リーサルラインと一致', () => {
  // 7000×2 をライフ0・手札1枚の相手へ（+3000が2回必要、手札1枚では最悪ケースでも止まらない）
  const attackers = [{ name: 'リーダー', power: 5000, leader: true }, { name: 'A', power: 5000 }];
  const opp = { leaderPower: 5000, life: 0, blockers: 0, activeDon: 0, events: 0, hand: 1 };
  const p = attackProblem(attackers, 4, opp, 7);
  const r = P.scoreAttack(p, [2, 2], [0, 1]);
  assert.strictEqual(r.mine.guaranteed, true);
  assert.strictEqual(r.mine.rate, 1);
  assert.strictEqual(r.mine.line, 3); // 必要手札4枚 → 3枚以下なら確定
  assert.strictEqual(r.score, 100);
});

test('アタック側: 配りすぎ・順番の誤りはエラー', () => {
  const p = P.generateProblem('attack', SETTINGS[0], L.makeRng(3));
  const n = p.attackers.length;
  const order = p.attackers.map((_, i) => i);
  const tooMany = p.attackers.map(() => 0); tooMany[0] = p.don + 1;
  assert.ok(P.scoreAttack(p, tooMany, order).error);
  const dup = order.slice(); dup[0] = dup[1];
  assert.ok(P.scoreAttack(p, p.attackers.map(() => 0), n > 1 ? dup : [5]).error);
  assert.ok(P.scoreAttack(p, p.attackers.map(() => -1), order).error);
});

test('出題設定のキャラの効果（なし／必ずあり）が守られる', () => {
  for (const kind of ['attack', 'defense']) {
    for (let s = 0; s < 15; s++) {
      const none = P.generateProblem(kind, Object.assign({ abilities: { double: 'none', banish: 'none', unblockable: 'none' } }, SETTINGS[0]), L.makeRng(300 + s));
      assert.ok(none.attackers.every((a) => !a.double && !a.banish && !a.unblockable));
      const always = P.generateProblem(kind, Object.assign({ abilities: { double: 'always', banish: 'always', unblockable: 'none' } }, SETTINGS[0]), L.makeRng(400 + s));
      assert.ok(always.attackers.some((a) => a.double), 'double');
      assert.ok(always.attackers.some((a) => a.banish), 'banish');
      assert.ok(always.attackers.every((a) => !a.unblockable));
      assert.ok(!always.attackers[0].double && !always.attackers[0].banish); // リーダーには付けない
    }
  }
});

test('出題設定のデッキ構成が使われる', () => {
  const deck = { size: 50, c2: 20, c1: 5, e4: 0, e3: 3 };
  const p = P.generateProblem('attack', Object.assign({ deck }, SETTINGS[0]), L.makeRng(77));
  assert.deepStrictEqual(p.deck, deck);
  const r = P.scoreAttack(p, p.best.dons, p.best.order);
  assert.strictEqual(r.score, 100);
  assert.strictEqual(r.mine.rate, p.best.rate);
});

test('効果ごとの寄与: バニッシュはライフで受けたカードを手札に加えさせない', () => {
  // キャラA 6000 → リーダー 6000、相手ライフ1・手札2枚
  const attackers = [{ name: 'リーダー', power: 5000, leader: true }, { name: 'A', power: 5000, banish: true }];
  const opp = { leaderPower: 5000, life: 1, blockers: 0, activeDon: 0, events: 0, hand: 2 };
  const p = attackProblem(attackers, 2, opp, 11);
  const eff = P.abilityEffects(p, [1, 1], [1, 0]);
  assert.strictEqual(eff.length, 1);
  assert.strictEqual(eff[0].label, 'バニッシュ');
  assert.ok(eff[0].diff > 0.05, String(eff[0].diff));
});

test('効果ごとの寄与: ライフ1のダブルアタックは効果なしと同じ', () => {
  const attackers = [{ name: 'リーダー', power: 5000, leader: true }, { name: 'A', power: 5000, double: true }];
  const opp = { leaderPower: 5000, life: 1, blockers: 0, activeDon: 0, events: 0, hand: 2 };
  const p = attackProblem(attackers, 2, opp, 12);
  const eff = P.abilityEffects(p, [1, 1], [1, 0]);
  assert.strictEqual(eff[0].label, 'ダブルアタック');
  assert.strictEqual(eff[0].diff, 0);
});

test('どんな手札なら守られるか: 7000×1・ライフ0・手札2枚', () => {
  const attackers = [{ name: 'リーダー', power: 5000, leader: true }];
  const base = { kind: 'attack', attackers, don: 2, deck: Object.assign({}, P.DECK), seed: 1 };
  const key = (l) => l.map((x) => x.join(',')).sort();
  // 相手ドン!!0: +2000×2 / +1000×1・+2000×1（1ドンイベントは使えない）
  let p = Object.assign({}, base, { opp: { leaderPower: 5000, life: 0, blockers: 0, activeDon: 0, events: 0, hand: 2 } });
  assert.deepStrictEqual(key(P.defendingHands(p, [2], [0]).list), key([[0, 2, 0, 0], [1, 1, 0, 0]]));
  // 相手ドン!!1: 1ドンイベント×1 でも守れる
  p = Object.assign({}, base, { opp: { leaderPower: 5000, life: 0, blockers: 0, activeDon: 1, events: 0, hand: 2 } });
  assert.deepStrictEqual(key(P.defendingHands(p, [2], [0]).list), key([[0, 2, 0, 0], [1, 1, 0, 0], [0, 0, 0, 1]]));
  // 0ドン+3000がデッキにあれば、それ1枚でも守れる
  p = Object.assign({}, base, { deck: Object.assign({}, P.DECK, { e3: 2 }), opp: { leaderPower: 5000, life: 0, blockers: 0, activeDon: 0, events: 0, hand: 2 } });
  assert.ok(key(P.defendingHands(p, [2], [0]).list).includes('0,0,1,0'));
});

test('相手側: 最少の守り方をそのまま答えると生き残れて100点（シード60個）', () => {
  for (let s = 0; s < 60; s++) {
    const st = SETTINGS[s % SETTINGS.length];
    const p = P.generateProblem('defense', st, L.makeRng(2000 + s));
    assert.ok(p.opp.hand >= 1);
    assert.ok(p.min);
    const answers = p.min.steps.map((st2) => ({ act: st2.act, cards: st2.cards, don: st2.don }));
    const r = P.scoreDefense(p, answers);
    assert.strictEqual(r.sim.ok, true, r.sim.reason + JSON.stringify(p));
    assert.strictEqual(r.score, 100);
    // 打点が足りるアタック列なので、全部受けるのはライフで負ける
    const allTake = p.min.steps.map(() => ({ act: 'take' }));
    assert.strictEqual(P.simulateDefense(p, allTake).ok, false);
  }
});

// 手作りの相手側問題
function defenseProblem(powers, dons, opp, flags) {
  const attackers = powers.map((pw, i) => Object.assign({ name: 'X' + i, power: pw }, (flags || [])[i]));
  const p = { kind: 'defense', attackers, don: 10, dons, order: attackers.map((_, i) => i), opp: Object.assign({ leaderPower: 5000, life: 0, blockers: 0, activeDon: 0, events: 0, hand: 3 }, opp) };
  p.min = P.minDefense(P.attackSeq(p), p.opp, p.opp.hand);
  return p;
}

test('相手側: 失敗の検出', () => {
  // 7000(+3000) → 6000(+2000)、ライフ1、手札2
  const p = defenseProblem([5000, 5000], [2, 1], { life: 1, hand: 2 });
  // 両方受ける → ライフ1で2点目
  let r = P.simulateDefense(p, [{ act: 'take' }, { act: 'take' }]);
  assert.strictEqual(r.ok, false); assert.strictEqual(r.failAt, 1); assert.ok(r.reason.includes('ライフ0'));
  assert.strictEqual(r.steps[1].act, 'lose');
  // 7000を+2000（1枚）で止める → 足りない
  r = P.simulateDefense(p, [{ act: 'counter', cards: 1, don: 0 }, { act: 'take' }]);
  assert.strictEqual(r.ok, false); assert.ok(r.reason.includes('+3,000が必要'));
  // ドン!!を使おうとしても相手のドン!!は0枚
  r = P.simulateDefense(p, [{ act: 'counter', cards: 1, don: 1 }, { act: 'take' }]);
  assert.strictEqual(r.ok, false); assert.ok(r.reason.includes('アクティブなドン!!が足りない'));
  // ブロッカー0体でブロック
  r = P.simulateDefense(p, [{ act: 'block' }, { act: 'take' }]);
  assert.strictEqual(r.ok, false); assert.ok(r.reason.includes('ブロッカーが足りない'));
  // 手札が足りない: 7000に2枚、6000に1枚 → 3枚必要だが手札2
  r = P.simulateDefense(p, [{ act: 'counter', cards: 2, don: 0 }, { act: 'counter', cards: 1, don: 0 }]);
  assert.strictEqual(r.ok, false); assert.ok(r.reason.includes('手札が足りない'));
  // ドン!!の枚数がカードより多い
  r = P.simulateDefense(p, [{ act: 'counter', cards: 1, don: 2 }, { act: 'take' }]);
  assert.strictEqual(r.ok, false); assert.ok(r.reason.includes('1枚につき1枚まで'));
  // 正解: 7000を受けて（手札+1で3枚）6000を1枚で止める → 1枚、または 7000を2枚で止めて6000を受ける → 2枚
  r = P.scoreDefense(p, [{ act: 'take' }, { act: 'counter', cards: 1, don: 0 }]);
  assert.strictEqual(r.sim.ok, true); assert.strictEqual(r.score, 100);
  r = P.scoreDefense(p, [{ act: 'counter', cards: 2, don: 0 }, { act: 'take' }]);
  assert.strictEqual(r.sim.ok, true); assert.strictEqual(r.score, 50);
});

test('相手側: ブロックされないアタック・ダブルアタック・ドン!!の使用', () => {
  const p = defenseProblem([5000, 5000], [4, 0], { life: 0, hand: 2, blockers: 1, activeDon: 1 }, [{ unblockable: true }]);
  let r = P.simulateDefense(p, [{ act: 'block' }, { act: 'counter', cards: 1 }]);
  assert.strictEqual(r.ok, false); assert.ok(r.reason.includes('ブロックされない'));
  // 9000(+5000) を ドン!!1枚で 4000+2000 の2枚、5000 をブロック
  r = P.scoreDefense(p, [{ act: 'counter', cards: 2, don: 1 }, { act: 'block' }]);
  assert.strictEqual(r.sim.ok, true); assert.strictEqual(r.score, 100);
  // ダブルアタックをライフ1で受けても負けない（ライフ0になって手札+1）。次のアタックはライフ0なので止める必要がある
  const q = defenseProblem([5000, 5000], [0, 0], { life: 1, hand: 0 }, [{ double: true }]);
  r = P.simulateDefense(q, [{ act: 'take' }, { act: 'counter', cards: 1, don: 0 }]);
  assert.strictEqual(r.ok, true, r.reason);
  assert.strictEqual(r.steps[0].taken, 1); assert.strictEqual(r.steps[0].after, 1);
  r = P.simulateDefense(q, [{ act: 'take' }, { act: 'take' }]);
  assert.strictEqual(r.ok, false); assert.ok(r.reason.includes('ライフ0'));
});

test('minDefense の最少枚数が素直な総当たりと一致（乱数200ケース）', () => {
  function naive(seq, opp, hand) {
    let best = Infinity;
    const rec = (i, dmg, blk, dl, cur, used) => {
      if (i === seq.length) { best = Math.min(best, used); return; }
      const a = seq[i];
      if (a.passesFree) return rec(i + 1, dmg, blk, dl, cur, used);
      if (dmg < opp.life) { const tk = Math.min(a.damage, opp.life - dmg); rec(i + 1, dmg + tk, blk, dl, cur + (a.banish ? 0 : tk), used); }
      if (blk < opp.blockers && !a.unblockable) rec(i + 1, dmg, blk + 1, dl, cur, used);
      for (let k = 1; k <= cur; k++) for (let d = 0; d <= Math.min(k, dl); d++) {
        if (2 * (k - d) + 4 * d >= a.r) rec(i + 1, dmg, blk, dl - d, cur - k, used + k);
      }
    };
    rec(0, 0, 0, opp.activeDon, hand, 0);
    return best === Infinity ? null : best;
  }
  const rng = L.makeRng(31337);
  const ri = (a, b) => a + Math.floor(rng() * (b - a + 1));
  for (let t = 0; t < 200; t++) {
    const n = ri(1, 4);
    const attackers = Array.from({ length: n }, () => ({ power: 1000 * ri(4, 7), double: rng() < 0.15, unblockable: rng() < 0.2, banish: rng() < 0.2 }));
    const opp = { leaderPower: 5000, life: ri(0, 2), blockers: ri(0, 1), activeDon: ri(0, 2), events: 0, hand: ri(0, 5) };
    const p = { attackers, dons: attackers.map(() => ri(0, 3)), order: attackers.map((_, i) => i), opp };
    const seq = P.attackSeq(p);
    const m = P.minDefense(seq, opp, opp.hand);
    assert.strictEqual(m ? m.used : null, naive(seq, opp, opp.hand), JSON.stringify(p));
  }
});

test('成績の記録', () => {
  const s = P.emptyStats();
  P.recordScore(s, 'attack', 100);
  P.recordScore(s, 'attack', 50);
  for (let i = 0; i < 12; i++) P.recordScore(s, 'defense', 0);
  assert.strictEqual(s.attack.n, 2); assert.strictEqual(s.attack.perfect, 1); assert.strictEqual(s.attack.sum, 150);
  assert.strictEqual(s.defense.recent.length, 10);
});

test('盤面: キャラのパワーの下限・上限、自分のリーダーのパワー、配れるドン!! 3〜10枚', () => {
  const dons = new Set();
  for (const kind of ['attack', 'defense']) {
    for (let s = 0; s < 15; s++) {
      const st = Object.assign({ charPower: { min: 8000, max: 12000 }, myLeaderPower: 6000, axis: 'count' }, SETTINGS[s % SETTINGS.length]);
      const p = P.generateProblem(kind, st, L.makeRng(600 + s));
      assert.strictEqual(p.attackers[0].power, 6000);
      for (const a of p.attackers.slice(1)) assert.ok(a.power >= 8000 && a.power <= 12000 && a.power % 1000 === 0, String(a.power));
      assert.ok(p.don >= 3 && p.don <= 10);
      dons.add(p.don);
    }
  }
  // 下限＝上限ならそのパワーだけ
  const p = P.generateProblem('defense', { charPower: { min: 9000, max: 9000 } }, L.makeRng(1));
  assert.ok(p.attackers.slice(1).every((a) => a.power === 9000));
  // 下限 > 上限はエラー
  assert.throws(() => P.generateProblem('attack', { charPower: { min: 8000, max: 5000 } }, L.makeRng(1)), /下限/);
  // ドン!!10枚の問題も出る（相手側は速いので多めに作る）
  for (let s = 0; s < 60 && !dons.has(10); s++) dons.add(P.generateProblem('defense', {}, L.makeRng(700 + s)).don);
  assert.ok(dons.has(10));
});

test('枚数軸: 品質条件を満たし、最善解は100点、確定する盤面としない盤面が出る（シード30個）', () => {
  const diffs = new Set();
  for (let s = 0; s < 30; s++) {
    const st = Object.assign({ axis: 'count' }, SETTINGS[s % SETTINGS.length]);
    const p = P.generateProblem('attack', st, L.makeRng(3000 + s));
    assert.strictEqual(p.axis, 'count');
    assert.strictEqual(p.deck, undefined); // デッキ構成は使わない
    const results = L.solve(p.attackers, p.don, p.opp, 'order').filter((r) => r.lethalPotential);
    const bestNeed = results[0].handBest;
    assert.strictEqual(p.countBest.need, bestNeed);
    assert.ok(bestNeed >= 2 && bestNeed <= 10);
    assert.ok(results.some((r) => r.handBest <= bestNeed - 2));
    const d = p.opp.hand - bestNeed;
    assert.ok(d >= -1 && d <= 1);
    diffs.add(d);
    const r = P.scoreCount(p, p.best.dons, p.best.order);
    assert.strictEqual(r.score, 100);
    assert.strictEqual(r.mine.guaranteed, d === -1);
  }
  assert.ok(diffs.has(-1) && (diffs.has(0) || diffs.has(1)));
});

test('枚数軸: 必要枚数の割合で採点、確定で頭打ち、打点不足は0点', () => {
  // リーダー5000・キャラ5000、ドン!!4枚、相手ライフ0・ブロッカー0・ドン!!0
  // 必要枚数（最悪ケース）: [4,0] → 9000(3枚)+5000(1枚)=4枚 / [3,1] → 3枚 / [1,1] → 6000×2 = 2枚
  const attackers = [{ name: 'リーダー', power: 5000, leader: true }, { name: 'A', power: 5000 }];
  const mk = (opp) => ({ kind: 'attack', axis: 'count', attackers, don: 4,
    opp: Object.assign({ leaderPower: 5000, life: 0, blockers: 0, activeDon: 0, events: 0, hand: 5 }, opp),
    countBest: { dons: [4, 0], order: [0, 1] } });
  let p = mk({});
  assert.strictEqual(P.scoreCount(p, [4, 0], [0, 1]).score, 100);
  assert.strictEqual(P.scoreCount(p, [3, 1], [0, 1]).mine.need, 3);
  assert.strictEqual(P.scoreCount(p, [3, 1], [0, 1]).score, 75);
  assert.strictEqual(P.scoreCount(p, [1, 1], [0, 1]).score, 50);
  // 相手の手札2枚: 必要3枚以上はどれも確定（needCap = 3）なので同じ点
  p = mk({ hand: 2 });
  const r31 = P.scoreCount(p, [3, 1], [0, 1]);
  assert.strictEqual(r31.score, 100);
  assert.strictEqual(r31.mine.guaranteed, true);
  assert.strictEqual(r31.aboveBest, false);
  assert.strictEqual(P.scoreCount(p, [1, 1], [0, 1]).score, 67);
  // 打点不足: 3体・相手リーダー6000・ライフ1で、ドン!!を全部リーダーに付けるとキャラ5000×2が届かない
  const three = attackers.concat([{ name: 'B', power: 5000 }]);
  p = Object.assign(mk({ leaderPower: 6000, life: 1, hand: 3 }), { attackers: three, countBest: { dons: [2, 1, 1], order: [0, 1, 2] } });
  const r = P.scoreCount(p, [4, 0, 0], [0, 1, 2]);
  assert.strictEqual(r.mine.lethal, false);
  assert.strictEqual(r.score, 0);
  assert.strictEqual(P.scoreCount(p, [2, 1, 1], [0, 1, 2]).score, 100);
  assert.ok(P.scoreCount(p, [9, 0, 0], [0, 1, 2]).error);
});

test('両軸: 2つの軸の最善と総合の判定、front はパレート最適', () => {
  let splitCount = 0;
  for (let s = 0; s < 4; s++) {
    const p = P.generateProblem('attack', Object.assign({ axis: 'both' }, SETTINGS[s % SETTINGS.length]), L.makeRng(4000 + s));
    assert.strictEqual(p.axis, 'both');
    if (p.split) splitCount++;
    for (const x of p.front) {
      for (const y of p.front) {
        if (x === y) continue;
        // front の中に、別の点に（余裕なしで）完全に負けている点はない
        assert.ok(!(y.needCap >= x.needCap && y.rate > x.rate + 0.02) && !(y.needCap > x.needCap && y.rate >= x.rate - 0.02));
      }
    }
    const v = P.scoreBoth(p, p.best.dons, p.best.order);
    assert.ok(v.verdict === 'value' || v.verdict === 'best', v.verdict);
    assert.strictEqual(v.value.score, 100);
    const c = P.scoreBoth(p, p.countBest.dons, p.countBest.order);
    assert.ok(c.verdict === 'count' || c.verdict === 'best', c.verdict);
    assert.strictEqual(c.count.score, 100);
    if (p.split) {
      assert.strictEqual(v.verdict, 'value');
      assert.strictEqual(c.verdict, 'count');
      assert.ok(c.countBestRate <= p.best.rate - 0.05);
    }
    // 打点不足（ドン!!0枚・順番そのまま）は、打点不足なら 'improve'
    const zero = P.scoreBoth(p, p.attackers.map(() => 0), p.attackers.map((_, i) => i));
    if (!zero.value.mine.lethal) assert.strictEqual(zero.verdict, 'improve');
  }
  assert.ok(splitCount >= 2, String(splitCount));
});

test('成績: 古い形式を補い、枚数軸・両軸の判定を記録する', () => {
  const old = { attack: { n: 3, perfect: 1, sum: 200, recent: [100, 50, 50] }, defense: { n: 1, perfect: 0, sum: 40, recent: [40] } };
  const s = P.normalizeStats(JSON.parse(JSON.stringify(old)));
  assert.strictEqual(s.attack.n, 3);
  assert.strictEqual(s.count.n, 0);
  assert.strictEqual(s.both.n, 0);
  P.recordScore(s, 'count', 100);
  P.recordScore(s, 'attack', 80);
  P.recordVerdict(s, 'value');
  P.recordVerdict(s, 'best');
  P.recordVerdict(s, 'improve');
  assert.strictEqual(s.count.n, 1); assert.strictEqual(s.attack.n, 4);
  assert.deepStrictEqual(s.both, { n: 3, best: 1, partial: 1, improve: 1 });
  assert.deepStrictEqual(P.normalizeStats(null), P.emptyStats());
});

test('問題作成の速さ（アタック側10問・相手側20問）', () => {
  let t = Date.now();
  for (let s = 0; s < 10; s++) P.generateProblem('attack', SETTINGS[2], L.makeRng(9000 + s));
  const ma = Date.now() - t;
  t = Date.now();
  for (let s = 0; s < 20; s++) P.generateProblem('defense', SETTINGS[2], L.makeRng(9100 + s));
  const md = Date.now() - t;
  console.log(`   (アタック側10問で${ma}ms、相手側20問で${md}ms)`);
  assert.ok(ma < 30000 && md < 15000); // キャラ5体・手札10枚まで出るので、アタック側は1問平均3秒まで許す
  // 高いパワー・ドン!!10枚まで・枚数軸・両軸
  const hi = Object.assign({ charPower: { min: 6000, max: 12000 } }, SETTINGS[2]);
  t = Date.now();
  for (let s = 0; s < 10; s++) P.generateProblem('attack', hi, L.makeRng(9200 + s));
  const mh = Date.now() - t;
  t = Date.now();
  for (let s = 0; s < 10; s++) P.generateProblem('attack', Object.assign({ axis: 'count' }, hi), L.makeRng(9300 + s));
  const mc = Date.now() - t;
  t = Date.now();
  let split = 0;
  for (let s = 0; s < 5; s++) if (P.generateProblem('attack', Object.assign({ axis: 'both' }, SETTINGS[2]), L.makeRng(9400 + s)).split) split++;
  const mb = Date.now() - t;
  console.log(`   (高パワーのアタック側10問で${mh}ms、枚数軸10問で${mc}ms、両軸5問で${mb}ms・2軸が分かれた盤面${split}/5)`);
  assert.ok(mh < 15000 && mc < 15000 && mb < 30000);
});

console.log(`\n${passed} tests passed`);
