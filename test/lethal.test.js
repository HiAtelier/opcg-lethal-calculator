// 実行: node test/lethal.test.js
const assert = require('assert');
const L = require('../lethal.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}

const opp = (o) => Object.assign({ leaderPower: 5000, life: 0, blockers: 0, activeDon: 0, events: 0 }, o);
const ev = (atk, dons, o) => L.evaluate(atk, dons, opp(o), true);

test('必要カウンター値（同値は攻撃側の勝ち）', () => {
  assert.strictEqual(L.requiredCounter(5000, 5000), 1000);
  assert.strictEqual(L.requiredCounter(7000, 5000), 3000);
  assert.strictEqual(L.requiredCounter(4000, 5000), 0);
});

test('必要枚数: ドン!!なしは1枚+2000まで、ドン!!1枚で1枚+4000まで、0ドンイベントは+3000', () => {
  assert.strictEqual(L.cardsNeeded(3, 0, 0).cards, 2); // 7000 → +2000×2
  assert.strictEqual(L.cardsNeeded(3, 1, 0).cards, 1); // ドン!!1枚で+3000/+4000
  assert.strictEqual(L.cardsNeeded(3, 0, 1).cards, 1); // 0ドン+3000
  assert.strictEqual(L.cardsNeeded(4, 0, 1).cards, 2); // +3000では8000は止まらない
  assert.strictEqual(L.cardsNeeded(8, 0, 0).cards, 4);
  assert.strictEqual(L.cardsNeeded(8, 2, 0).cards, 2);
  assert.strictEqual(L.cardsNeeded(8, 1, 0).cards, 3);
});

test('イベント枚数を固定すれば、ドン!!1枚につき手札1枚ずつ節約（上限まで）', () => {
  for (let r = 1; r <= 14; r++) {
    for (let e = 0; e <= 3; e++) {
      const base = L.cardsExact(r, 0, e);
      if (!base) continue;
      const floor = L.cardsExact(r, 10, e);
      for (let d = 0; d <= floor.don; d++) {
        assert.strictEqual(L.cardsExact(r, d, e).cards, Math.max(floor.cards, base.cards - d), `r=${r} e=${e} d=${d}`);
      }
    }
  }
});

test('ちょうどe枚の計算と総当たりが一致する', () => {
  for (let r = 1; r <= 14; r++) for (let d = 0; d <= 4; d++) for (let e = 0; e <= 2; e++) {
    let best = Infinity;
    for (let ee = 0; ee <= e; ee++) { const c = L.cardsExact(r, d, ee); if (c) best = Math.min(best, c.cards); }
    assert.strictEqual(best, L.cardsNeeded(r, d, e).cards, `r=${r} d=${d} e=${e}`);
  }
});

test('イベントとドン!!の組み合わせ（+8000をイベント2枚・ドン1枚で）', () => {
  // +3000×2 では足りず、ドン!!1枚の+4000と組んでも 4000+3000 で足りない → 3枚
  const r = ev([{ power: 5000 }], [7], { activeDon: 1, events: 2 }); // 12000 → +8000
  assert.strictEqual(r.cards, 3);
  const r2 = ev([{ power: 5000 }], [7], { activeDon: 2, events: 2 });
  assert.strictEqual(r2.cards, 2);
});

test('相手のアクティブドン!!で必要枚数が減る', () => {
  const atk = [{ power: 5000 }, { power: 5000 }];
  assert.strictEqual(ev(atk, [2, 2], { activeDon: 0 }).cards, 4); // 7000×2 → 2枚ずつ
  assert.strictEqual(ev(atk, [2, 2], { activeDon: 1 }).cards, 3);
  assert.strictEqual(ev(atk, [2, 2], { activeDon: 2 }).cards, 2);
  assert.strictEqual(ev(atk, [2, 2], { activeDon: 2 }).cardsNoDon, 4);
});

test('0ドン+3000イベント', () => {
  const r = ev([{ power: 5000 }], [2], { events: 1 }); // 7000
  assert.strictEqual(r.cards, 1);
});

test('ライフ1・アタック2回: 安い方を止めればよい', () => {
  const r = ev([{ power: 5000 }, { power: 5000 }], [0, 4], { life: 1 });
  assert.strictEqual(r.cards, 1);
});

test('順番: 受けたライフは後のアタックにしか使えない', () => {
  const atk = L.evaluate([{ power: 5000 }, { power: 5000 }], [0, 4], opp({ life: 1 })).attacks;
  const [weak, strong] = atk; // 5000 と 9000
  // 弱い順: 5000を受けても9000に3枚必要 → 5000を1枚で止めるのが最善 → 手札1枚
  assert.strictEqual(L.bestDefense([weak, strong], opp({ life: 1 }), true).hand, 1);
  // 強い順: 9000を受けて得たカードで5000を止められる → 手札0枚でも守れる
  assert.strictEqual(L.bestDefense([strong, weak], opp({ life: 1 }), true).hand, 0);
  const r = ev([{ power: 5000 }, { power: 5000 }], [0, 4], { life: 1 });
  assert.strictEqual(r.handBest, 1);
  assert.strictEqual(r.handWeakFirst, 1);
  assert.strictEqual(r.handStrongFirst, 0);
});

test('バニッシュで受けたライフは手札に加わらない', () => {
  const atk = L.evaluate([{ power: 5000, banish: true }, { power: 5000 }], [0, 4], opp({ life: 1 })).attacks;
  const [ban, strong] = atk;
  // 9000→5000(バニッシュ): 9000を受けて+1枚 → 5000を止める → 0枚
  assert.strictEqual(L.bestDefense([strong, ban], opp({ life: 1 }), true).hand, 0);
  // 5000(バニッシュ)→9000: バニッシュを受けても手札は増えない → 5000を止めるのが最善 → 1枚
  assert.strictEqual(L.bestDefense([ban, strong], opp({ life: 1 }), true).hand, 1);
});

test('相手リーダー6000: 同じアタックでも要求値が1000下がる', () => {
  assert.strictEqual(L.requiredCounter(6000, 6000), 1000);
  assert.strictEqual(L.requiredCounter(7000, 6000), 2000);
  const r5 = ev([{ power: 5000 }, { power: 5000 }], [2, 2], { leaderPower: 5000 }); // 7000×2
  const r6 = ev([{ power: 5000 }, { power: 5000 }], [2, 2], { leaderPower: 6000 });
  assert.strictEqual(r5.cards, 4); // +3000×2 → 2枚ずつ
  assert.strictEqual(r6.cards, 2); // +2000×2 → 1枚ずつ
});

test('相手リーダー7000/8000: 届かないアタックは打点にならない', () => {
  const atk = [{ power: 5000, leader: true }, { power: 5000 }, { power: 6000 }];
  assert.strictEqual(ev(atk, [0, 0, 0], { leaderPower: 7000, life: 0 }).lethalPotential, false);
  const r2 = ev(atk, [2, 0, 1], { leaderPower: 7000, life: 0 }); // 7000/5000/7000
  assert.strictEqual(r2.lethalPotential, true);
  assert.strictEqual(r2.cards, 2);
  // 相手リーダー8000・ライフ1: 3体とも届かせるには 3+3+2=8ドン必要 → 6ドンでは最大2体
  const res = L.solve(atk, 6, opp({ leaderPower: 8000, life: 1 }), 'order');
  assert.strictEqual(res[0].lethalPotential, true);
  assert.ok(res[0].attacks.filter((a) => !a.passesFree).length <= 2);
});

test('自分のリーダーもアタッカーとして配分・順番に入る', () => {
  const atk = [{ name: 'リーダー', power: 5000, leader: true }, { name: 'キャラ', power: 4000 }];
  const res = L.solve(atk, 3, opp({ life: 0 }), 'order');
  assert.ok(res[0].bestOrder.seq.some((a) => a.leader));
  assert.ok(res.every((r) => r.attacks[0].leader));
});

test('ブロッカーは重いアタックを止める', () => {
  const r = ev([{ power: 5000 }, { power: 5000 }], [0, 4], { blockers: 1 });
  assert.strictEqual(r.cards, 1);
});

test('ブロックされないアタックはブロッカーで止められない', () => {
  const r = ev([{ power: 5000 }, { power: 5000, unblockable: true }], [0, 4], { blockers: 1 });
  assert.strictEqual(r.cards, 3); // 9000(+5000必要)は+2000×3
});

test('ダブルアタック: ライフ1では勝ちにならない（公式Q&A No.20）', () => {
  // ライフ1にダブルアタックが通ってもライフ0になるだけ
  assert.strictEqual(ev([{ power: 5000, double: true }], [0], { life: 1 }).lethalPotential, false);
  // ライフ0なら1回通れば勝ち
  assert.strictEqual(ev([{ power: 5000, double: true }], [0], { life: 0 }).lethalPotential, true);
  // ライフ1でダブルアタック＋通常: 2回とも通せば勝ち（どちらか1回を止めればよい）
  const r = ev([{ power: 5000, double: true }, { power: 5000 }], [0, 0], { life: 1 });
  assert.strictEqual(r.lethalPotential, true);
  assert.strictEqual(r.cards, 1);
  // ライフ1では「効果なし」と同じ価値
  const plain = ev([{ power: 5000 }, { power: 5000 }], [1, 1], { life: 1 });
  const da = ev([{ power: 5000, double: true }, { power: 5000 }], [1, 1], { life: 1 });
  assert.strictEqual(da.handBest, plain.handBest);
  assert.strictEqual(da.cards, plain.cards);
});

test('ダブルアタック: ライフ2以上ならライフを2枚減らせる。順番が大事', () => {
  // ライフ2: ダブルアタック→通常 なら2回でとどめ、通常→ダブルアタック だと2回目はライフ1で1枚分にしかならない
  const atk = L.evaluate([{ power: 5000, double: true }, { power: 5000 }], [0, 0], opp({ life: 2 })).attacks;
  const [da, n] = atk;
  assert.strictEqual(L.lethalIfAllTaken([da, n], 2), true);
  assert.strictEqual(L.lethalIfAllTaken([n, da], 2), false);
  // 順番を選べるなら打点は足りる
  assert.strictEqual(ev([{ power: 5000, double: true }, { power: 5000 }], [0, 0], { life: 2 }).lethalPotential, true);
  // ダブルアタックを受けると、ライフ2枚分の手札が増える（相手は受けて2枚得てから2回目を止める）
  assert.strictEqual(L.bestDefense([da, n], opp({ life: 2 }), true).hand, 0);
  // バニッシュ付きのダブルアタックなら手札は増えない
  const atk2 = L.evaluate([{ power: 5000, double: true, banish: true }, { power: 5000 }], [0, 0], opp({ life: 2 })).attacks;
  assert.strictEqual(L.bestDefense([atk2[0], atk2[1]], opp({ life: 2 }), true).hand, 1);
});

test('打点不足', () => {
  assert.strictEqual(ev([{ power: 5000 }, { power: 5000 }], [3, 3], { life: 2 }).lethalPotential, false);
  assert.strictEqual(ev([{ power: 3000 }, { power: 5000 }], [0, 0], { life: 1 }).lethalPotential, false);
});

test('確定リーサル判定', () => {
  const r = ev([{ power: 5000 }, { power: 5000 }], [2, 2], { hand: 3 });
  assert.strictEqual(r.cards, 4);
  assert.strictEqual(r.guaranteed, true);
  const r2 = ev([{ power: 5000 }, { power: 5000 }], [2, 2], { hand: 3, activeDon: 1 });
  assert.strictEqual(r2.cards, 3);
  assert.strictEqual(r2.guaranteed, false);
});

test('均等配分が偏った配分より要求値が高い', () => {
  const atk = [{ power: 5000 }, { power: 5000 }, { power: 5000 }];
  const res = L.solve(atk, 6, opp({ life: 1 }), 'cards');
  assert.deepStrictEqual(res[0].dons.slice().sort(), [2, 2, 2]);
  assert.strictEqual(res[0].cards, 4);
});

test('同じ性能のアタッカーの入れ替えは重複させない', () => {
  assert.strictEqual(L.solve([{ power: 5000 }, { power: 5000 }], 2, opp({}), 'cards').length, 2);
  const atk = L.evaluate([{ power: 5000 }, { power: 5000 }, { power: 6000 }], [0, 0, 0], opp({})).attacks;
  assert.strictEqual(L.distinctOrders(atk).length, 3);
});

test('最善の守り方が素直な総当たりと一致する（乱数300ケース）', () => {
  // 素直な総当たり: 各アタックで 受ける／ブロック／カウンター（ドン!!とイベントの枚数も全通り）
  function naive(seq, o, lifeUsable) {
    let best = Infinity;
    const rec = (i, dmg, blk, dl, el, cum, gained, hand) => {
      if (i === seq.length) { best = Math.min(best, hand); return; }
      const a = seq[i];
      if (a.passesFree) return rec(i + 1, dmg, blk, dl, el, cum, gained, hand);
      if (dmg < o.life) { const tk = Math.min(a.damage, o.life - dmg); rec(i + 1, dmg + tk, blk, dl, el, cum, gained + (a.banish ? 0 : tk), hand); }
      if (blk < o.blockers && !a.unblockable) rec(i + 1, dmg, blk + 1, dl, el, cum, gained, hand);
      for (let d = 0; d <= dl; d++) for (let e = 0; e <= el; e++) {
        // ちょうど d 枚のドン!!と e 枚のイベントで止める最小枚数
        let k = null;
        for (let kk = Math.max(1, d + e); kk <= 20 && k === null; kk++) if (2 * (kk - d - e) + 3 * e + 4 * d >= a.r) k = kk;
        const c2 = cum + k;
        rec(i + 1, dmg, blk, dl - d, el - e, c2, gained, Math.max(hand, c2 - (lifeUsable ? gained : 0)));
      }
    };
    rec(0, 0, 0, o.activeDon, o.events, 0, 0, 0);
    return best;
  }
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let t = 0; t < 300; t++) {
    const n = 1 + rnd(4);
    const atk = Array.from({ length: n }, () => ({ power: 3000 + 1000 * rnd(4), double: rnd(5) === 0, unblockable: rnd(4) === 0, banish: rnd(4) === 0 }));
    const dons = atk.map(() => rnd(4));
    const o = opp({ life: rnd(3), blockers: rnd(2), activeDon: rnd(4), events: rnd(3) });
    const attacks = L.evaluate(atk, dons, o).attacks;
    for (const lifeUsable of [false, true]) {
      assert.strictEqual(L.bestDefense(attacks, o, lifeUsable).hand, naive(attacks, o, lifeUsable),
        JSON.stringify({ atk, dons, o, lifeUsable }));
    }
  }
});

test('最善の順番の探索（打ち切りあり）が全順番の一覧と一致する', () => {
  let seed = 999;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let t = 0; t < 100; t++) {
    const n = 2 + rnd(3);
    const atk = Array.from({ length: n }, () => ({ power: 4000 + 1000 * rnd(3), banish: rnd(4) === 0, double: rnd(6) === 0 }));
    const dons = atk.map(() => rnd(3));
    const o = opp({ life: rnd(3), blockers: rnd(2), activeDon: rnd(3), events: rnd(2) });
    const r = L.evaluate(atk, dons, o, true);
    assert.strictEqual(r.handBest, L.orderTable(r.attacks, o)[0].defense.hand);
  }
});

/* ===================== パターン指定モード ===================== */

test('守り方の選択肢: ライフ1・5000→9000', () => {
  const p = L.evaluatePattern([{ power: 5000 }, { power: 5000 }], [0, 4], [0, 1], opp({ life: 1 }));
  const opts = p.options.map((o) => [o.hand, o.value]);
  // 5000を止めて9000を受ける: 手札1枚・+1000 / 5000を受けて9000を止める: 3枚（受けた1枚を使えば手札2枚）・+5000
  assert.deepStrictEqual(opts, [[1, 1000]]); // +5000 の方は手札もカウンター値も多いので除かれる
  assert.strictEqual(p.noLife.cards, 1);
  assert.strictEqual(p.withLife.hand, 1);
});

test('守り方の選択肢: 手札とカウンター値のトレードオフが残る', () => {
  // ライフ1、7000(+3000) → 6000(+2000) → 6000(+2000): 2回止める
  const p = L.evaluatePattern([{ power: 5000 }, { power: 5000 }, { power: 5000 }], [2, 1, 1], [0, 1, 2], opp({ life: 1 }));
  const opts = p.options.map((o) => [o.hand, o.value]);
  // 7000を受けて6000×2を止める: 2枚−受けた1枚=手札1枚・+4000
  assert.deepStrictEqual(opts[0], [1, 4000]);
  assert.ok(opts.every(([h, v], i) => i === 0 || (h > opts[i - 1][0] && v < opts[i - 1][1])));
});

test('守り方の選択肢の最小手札が bestDefense と一致する（乱数100ケース）', () => {
  let seed = 4242;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let t = 0; t < 100; t++) {
    const n = 1 + rnd(4);
    const atk = Array.from({ length: n }, () => ({ power: 4000 + 1000 * rnd(3), banish: rnd(4) === 0, double: rnd(6) === 0, unblockable: rnd(4) === 0 }));
    const dons = atk.map(() => rnd(4));
    const o = opp({ life: rnd(3), blockers: rnd(2), activeDon: rnd(3), events: rnd(2) });
    const order = atk.map((_, i) => i);
    const p = L.evaluatePattern(atk, dons, order, o);
    assert.strictEqual(p.options[0].hand, p.withLife.hand);
    assert.strictEqual(Math.min(...p.options.map((x) => x.hand)), p.withLife.hand);
  }
});

/* ===================== 手札未知モード ===================== */

const atkSeq = (powers, o, flags) => L.evaluate(powers.map((p, i) => Object.assign({ power: p }, (flags || [])[i])), powers.map(() => 0), opp(o)).attacks;
const H = (c0, c1, c2, e3, e4) => [c0, c1, c2, e3, e4];

test('canSurvive: +2000が2枚あれば7000を止められる', () => {
  const seq = atkSeq([7000], {});
  assert.strictEqual(L.canSurvive(seq, opp({}), H(0, 0, 2, 0, 0), []), true);
  assert.strictEqual(L.canSurvive(seq, opp({}), H(0, 0, 1, 0, 0), []), false);
  assert.strictEqual(L.canSurvive(seq, opp({}), H(0, 1, 1, 0, 0), []), true);  // +2000+1000
  assert.strictEqual(L.canSurvive(seq, opp({}), H(3, 0, 0, 0, 0), []), false); // カウンターなし
});

test('canSurvive: 1ドンイベントは相手のドン!!がないと使えない', () => {
  const seq = atkSeq([8000], {});
  assert.strictEqual(L.canSurvive(seq, opp({ activeDon: 0 }), H(0, 0, 0, 0, 1), []), false);
  assert.strictEqual(L.canSurvive(seq, opp({ activeDon: 1 }), H(0, 0, 0, 0, 1), []), true);
  assert.strictEqual(L.canSurvive(seq, opp({}), H(0, 0, 0, 1, 0), []), false); // +3000では8000(+4000必要)は止まらない
});

test('canSurvive: ライフで受けたカードは後のアタックに使える（バニッシュは除く）', () => {
  const seq = atkSeq([5000, 6000], { life: 1 });
  // 5000を受けてライフの+2000を手札に → 6000を止める
  assert.strictEqual(L.canSurvive(seq, opp({ life: 1 }), H(0, 0, 0, 0, 0), [2]), true);
  assert.strictEqual(L.canSurvive(seq, opp({ life: 1 }), H(0, 0, 0, 0, 0), [0]), false);
  const ban = atkSeq([5000, 6000], { life: 1 }, [{ banish: true }]);
  assert.strictEqual(L.canSurvive(ban, opp({ life: 1 }), H(0, 0, 0, 0, 0), [2]), false);
  // 順番が逆（6000→5000）でも、6000を受けて得た+2000で5000を止められる
  const rev = [seq[1], seq[0]];
  assert.strictEqual(L.canSurvive(rev, opp({ life: 1 }), H(0, 0, 0, 0, 0), [2]), true);
});

test('canSurvive: ブロッカー', () => {
  const seq = atkSeq([9000, 5000], {});
  assert.strictEqual(L.canSurvive(seq, opp({ blockers: 1 }), H(0, 1, 0, 0, 0), []), true);
  assert.strictEqual(L.canSurvive(seq, opp({ blockers: 0 }), H(0, 1, 0, 0, 0), []), false);
});

test('サンプル: 非復元抽出と分かっている手札', () => {
  const s = L.drawSamples({ size: 50, c2: 8, c1: 12, e4: 6, e3: 0 }, [1, 0, 2, 0, 0], 5, 2, 300, 1);
  for (const x of s) {
    assert.strictEqual(x.hand.reduce((a, b) => a + b, 0), 5);
    assert.ok(x.hand[0] >= 1 && x.hand[2] >= 2);
    assert.strictEqual(x.lifeSeq.length, 2);
    assert.ok(x.hand[2] + x.lifeSeq.filter((t) => t === 2).length <= 8);
  }
  assert.deepStrictEqual(L.drawSamples({ c2: 8, c1: 12 }, null, 4, 1, 5, 99), L.drawSamples({ c2: 8, c1: 12 }, null, 4, 1, 5, 99));
  assert.throws(() => L.drawSamples({ c2: 40, c1: 20 }, null, 4, 1, 5, 1));
  assert.throws(() => L.drawSamples({ c2: 8 }, [0, 0, 3, 0, 0], 2, 1, 5, 1));
});

test('整合性: デッキが全部+2000・相手ドン!!0なら、成功率は最悪ケースの確定判定と一致（乱数80ケース）', () => {
  let seed = 777;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const deck = { size: 50, c2: 50 };
  for (let t = 0; t < 80; t++) {
    const n = 1 + rnd(4);
    const atk = Array.from({ length: n }, () => ({ power: 4000 + 1000 * rnd(3), banish: rnd(4) === 0, double: rnd(6) === 0 }));
    const dons = atk.map(() => rnd(4));
    const hand = rnd(5);
    const o = opp({ life: rnd(3), blockers: rnd(2), hand });
    const r = L.evaluate(atk, dons, o, true);
    const samples = L.drawSamples(deck, null, hand, o.life, 5, t);
    const s = L.successRate(r.bestOrder.seq, o, samples);
    assert.strictEqual(s.rate, r.guaranteed ? 1 : 0, JSON.stringify({ atk, dons, o }));
  }
});

test('デッキにカウンターがなければ、ブロッカーで足りない限り成功率100%', () => {
  const seq = atkSeq([5000, 5000], { life: 0 });
  const samples = L.drawSamples({ size: 50 }, null, 6, 0, 50, 3);
  assert.strictEqual(L.successRate(seq, opp({}), samples).rate, 1);
  assert.strictEqual(L.successRate(seq, opp({ blockers: 2 }), samples).rate, 0);
});

test('solveUnknown: 同じシードなら同じ結果、成功率の高い順', () => {
  const atk = [{ power: 5000, leader: true }, { power: 5000 }, { power: 6000 }];
  const o = opp({ life: 1, hand: 4 });
  const deck = { size: 50, c2: 8, c1: 12, e4: 6 };
  const runIt = () => { const g = L.solveUnknown(atk, 6, o, deck, null, { n1: 100, n2: 400 }); let x; while (!(x = g.next()).done); return x.value; };
  const a = runIt(), b = runIt();
  assert.deepStrictEqual(a.map((r) => r.unknown.rate), b.map((r) => r.unknown.rate));
  const top = a.filter((r) => r.unknown.stage === 2);
  for (let i = 1; i < top.length; i++) assert.ok(top[i - 1].unknown.rate >= top[i].unknown.rate);
  // 最悪ケースで確定なら成功率100%
  const g2 = L.solveUnknown(atk, 6, opp({ life: 1, hand: 2 }), deck, null, { n1: 100, n2: 400 });
  let x; while (!(x = g2.next()).done);
  for (const r of x.value) if (r.guaranteed) assert.strictEqual(r.unknown.rate, 1);
});

test('同じアタックになる配り方は1つにまとめる', () => {
  // リーダー5000・キャラ5000にドン3: (2,1) と (1,2) はどちらも 7000/6000
  const res = L.solve([{ power: 5000, leader: true }, { power: 5000 }], 3, opp({}), 'order');
  assert.strictEqual(res.length, 2); // 8000/5000 と 7000/6000
});

console.log(`\n${passed} tests passed`);
