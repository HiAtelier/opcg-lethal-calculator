/*
 * 練習モード: 問題の作成と採点（ブラウザ / Node 両対応。lethal.js の Lethal を使う）
 *
 * - アタック側: 判断軸（settings.axis）を選ぶ
 *     値軸 'value': 相手の手札の中身が分からない前提での「リーサル成功率」で採点（確定する盤面は100%）
 *                   点数 = 自分の成功率 ÷ 最善の成功率 × 100（同じサンプル集合で比べる）
 *     枚数軸 'count': 最悪ケース（手札もライフのカードもすべて+2000、ドン!!で+4000）で、相手が守るのに要る手札の枚数で採点
 *                   点数 = 自分の必要枚数 ÷ 最善の必要枚数 × 100（必要枚数は「相手の手札+1枚」＝確定で頭打ち）
 *     両軸 'both' : 2つの点数を別々に出し、総合の判定（最善／正解（〇〇軸寄り）／改善の余地あり）を付ける
 * - 相手側   : 最悪ケース（手札はすべて+2000、ドン!!で+4000）で、生き残れたか。
 *               生き残れたら、最少の手札の枚数 ÷ 使った手札の枚数
 */
(function (root) {
  'use strict';
  const Lethal = typeof module !== 'undefined' && module.exports ? require('./lethal.js') : root.Lethal;

  const LEADER_POWERS = [5000, 6000, 7000, 8000];
  const CHAR_POWER = { min: 3000, max: 7000 }; // キャラの元のパワーの初期値（1000刻みで均等に選ぶ）
  const CHAR_NAMES = ['キャラA', 'キャラB', 'キャラC', 'キャラD', 'キャラE'];
  // アタック側の相手のデッキ構成（手札未知モードの初期値と同じ）
  const DECK = { size: 50, c2: 8, c1: 12, e4: 6, e3: 0 };
  // アタック側の成功率計算の設定（問題作成と採点で同じサンプルを使う）
  const UNKNOWN_OPTS = { n1: 150, n2: 1000, top: 10 };
  const FULL_MARK_MARGIN = 0.02; // 最善との差がこれ以内なら満点（乱数のブレ）
  const SPLIT_MARGIN = 0.05;     // 両軸の問題: 枚数軸の最善の成功率が、値軸の最善よりこれ以上低い盤面を選ぶ

  const ri = (rng, a, b) => a + Math.floor(rng() * (b - a + 1));
  const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

  /** 指定された条件以外をランダムに決めた盤面 */
  function makeBoard(settings, rng, limits) {
    const nChars = ri(rng, 1, limits.maxChars);
    const cp = charPowerRange(settings);
    const attackers = [{ name: 'リーダー', power: Number(settings.myLeaderPower) || 5000, leader: true }];
    // キャラの効果: 'none'（なし）| 'random'（それぞれ約1割）| 'always'（キャラ1体以上に必ず付く）
    const abil = settings.abilities || {};
    const mode = (key) => abil[key] || 'random';
    for (let i = 0; i < nChars; i++) {
      const c = { name: CHAR_NAMES[i], power: 1000 * ri(rng, cp.min / 1000, cp.max / 1000) };
      for (const key of ['double', 'unblockable', 'banish']) c[key] = mode(key) === 'none' ? false : rng() < 0.1;
      attackers.push(c);
    }
    for (const key of ['double', 'unblockable', 'banish']) {
      if (mode(key) === 'always' && !attackers.some((a) => a[key])) attackers[1 + Math.floor(rng() * nChars)][key] = true;
    }
    const don = ri(rng, 3, MAX_DON);
    let blockers;
    if (settings.blockers === 'none') blockers = 0;
    else if (settings.blockers === 'yes') blockers = rng() < 0.8 ? 1 : 2;
    else { const x = rng(); blockers = x < 0.5 ? 0 : x < 0.85 ? 1 : 2; }
    const opp = {
      leaderPower: settings.leaderPower === 'random' || settings.leaderPower === undefined
        ? pick(rng, LEADER_POWERS) : Number(settings.leaderPower),
      life: ri(rng, 0, 3),
      blockers,
      activeDon: settings.oppDon === 'random' || settings.oppDon === undefined ? ri(rng, 0, 3) : Number(settings.oppDon),
      events: 0,
      hand: ri(rng, 2, MAX_HAND),
    };
    return { attackers, don, opp };
  }

  const MAX_DON = 10; // 配れるドン!!は 3〜10枚
  const MAX_CHARS = 5; // キャラは 1〜5体（アタック側・相手側とも）
  const MAX_HAND = 10; // 相手の手札は最大10枚（値軸・両軸は 2〜10枚から均等、枚数軸・相手側は必要枚数から決めて10枚まで）

  /** キャラのパワーの下限・上限（1000刻み）。下限 > 上限ならエラー */
  function charPowerRange(settings) {
    const cp = Object.assign({}, CHAR_POWER, settings.charPower || {});
    const min = 1000 * Math.round(Number(cp.min) / 1000), max = 1000 * Math.round(Number(cp.max) / 1000);
    if (!(min >= 1000 && max >= min)) throw new Error('キャラのパワーの下限・上限を確認してください（1000以上で、下限は上限以下）。');
    return { min, max };
  }

  function shuffle(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /**
   * 問題を作る（ジェネレーター。途中で進捗 {tries} を yield し、最後に問題を return する）
   * @param kind     'attack'（配り方と順番を答える）| 'defense'（守り方を答える）
   * @param settings {oppDon: 0以上|'random'（ランダムは0〜3）, blockers: 'none'|'yes'|'random', leaderPower: 1000以上|'random'（ランダムは5000〜8000）,
   *                   deck: {size, c1, c2, e3, e4}（アタック側の相手のデッキ構成。省略時は DECK）,
   *                   abilities: {double, banish, unblockable}: それぞれ 'none' | 'random' | 'always'（省略時 'random'）,
   *                   axis: 'value' | 'count' | 'both'（アタック側の判断軸。省略時 'value'）,
   *                   charPower: {min, max}（キャラの元のパワー。省略時 3000〜7000）, myLeaderPower（自分のリーダー。省略時 5000）}
   * @param rng      乱数（省略時 Math.random）
   */
  function* generateProblemSteps(kind, settings, rng) {
    rng = rng || Math.random;
    settings = settings || {};
    const axis = settings.axis || 'value';
    charPowerRange(settings); // 設定の誤りは最初に知らせる
    const maxTries = kind === 'attack' ? (axis === 'count' ? 150 : 40) : 80;
    let fallback = null;
    for (let tries = 0; tries < maxTries; tries++) {
      yield { tries };
      const limits = { maxChars: MAX_CHARS };
      const board = makeBoard(settings, rng, limits);
      if (kind === 'attack') {
        let p;
        if (axis === 'count') p = countProblemFor(board, rng);
        else {
          p = yield* attackProblemFor(board, rng, settings.deck || DECK);
          if (p && p.problem && axis === 'both') p = bothProblemFor(p);
        }
        if (p && p.ok) return p.problem;
        if (p && p.problem && !fallback) fallback = p.problem;
      } else {
        const results = Lethal.solve(board.attackers, board.don, board.opp, 'order');
        const lethal = results.filter((r) => r.lethalPotential);
        if (lethal.length === 0) continue;
        // 打点が足りる配り方のうち、上位半分から1つ選び、順番はランダム
        const r = lethal[Math.floor(rng() * Math.ceil(lethal.length / 2))];
        const seq = shuffle(r.attacks, rng);
        const need = Lethal.bestDefense(seq, board.opp, true).hand;
        if (need < 1 || need > MAX_HAND) continue;
        const opp = Object.assign({}, board.opp, { hand: Math.min(MAX_HAND, need + (rng() < 0.5 ? 0 : 1)) });
        const problem = Object.assign({ kind }, board, {
          opp,
          dons: r.dons.slice(),
          order: seq.map((a) => a.index),
        });
        problem.min = minDefense(attackSeq(problem), opp, opp.hand);
        if (problem.min) return problem;
      }
    }
    if (fallback) return fallback;
    throw new Error('条件に合う問題を作れませんでした。条件を変えてもう一度試してください。');
  }

  // アタック側: 成功率を計算し、品質条件を満たすか調べる
  function* attackProblemFor(board, rng, deck) {
    // 打点が足りる配り方がなければ成功率の計算をしない（最悪ケースの計算で先にふるいにかける）
    const worst = Lethal.solve(board.attackers, board.don, board.opp, 'order');
    if (!worst.some((r) => r.lethalPotential)) return null;
    const seed = 1 + Math.floor(rng() * 1e9);
    const gen = Lethal.solveUnknown(board.attackers, board.don, board.opp, deck, null, Object.assign({ seed }, UNKNOWN_OPTS));
    let x;
    while (!(x = gen.next()).done) yield x.value;
    const results = x.value;
    const best = results[0];
    const rate = best.unknown.rate;
    const problem = Object.assign({ kind: 'attack', axis: 'value' }, board, {
      deck: Object.assign({ size: 50, c1: 0, c2: 0, e3: 0, e4: 0 }, deck),
      seed,
      best: {
        dons: best.dons.slice(),
        order: best.unknown.bestSeq.map((a) => a.index),
        rate,
      },
    });
    // 品質条件: 最善の成功率が20%以上、打点が足りるのに最善より15ポイント以上低い配り方がある
    const worse = results.some((r) => r.lethalPotential && r.unknown.rate <= rate - 0.15);
    return { ok: rate >= 0.2 && worse, problem: rate >= 0.2 ? problem : null, results };
  }

  const indexOrder = (seq) => seq.map((a) => a.index);

  // 枚数軸: 最悪ケースの計算だけで問題を作る（デッキ構成は使わない）
  function countProblemFor(board, rng) {
    const results = Lethal.solve(board.attackers, board.don, board.opp, 'order');
    const lethal = results.filter((r) => r.lethalPotential);
    if (lethal.length === 0) return null;
    const top = lethal[0]; // 'order' の並びは handBest の大きい順
    const bestNeed = top.handBest;
    if (bestNeed < 2 || bestNeed > MAX_HAND) return null;
    // 品質条件: 打点は足りるが、必要枚数が最善より2枚以上少ない配り方がある（選び方で差がつく）
    const spread = lethal.some((r) => r.handBest <= bestNeed - 2);
    // 相手の手札は後から決める: bestNeed−1 なら確定、bestNeed・bestNeed+1 なら確定しない
    const hand = Math.min(MAX_HAND, bestNeed - 1 + ri(rng, 0, 2));
    const best = { dons: top.dons.slice(), order: indexOrder(top.bestOrder.seq), need: bestNeed };
    const problem = Object.assign({ kind: 'attack', axis: 'count' }, board, {
      opp: Object.assign({}, board.opp, { hand }),
      best,
      countBest: best,
    });
    return { ok: spread, problem };
  }

  // y が x を支配する（どちらの軸でも劣らず、どちらかで上回る。成功率は FULL_MARK_MARGIN 以内なら同じ）
  function dominates(y, x) {
    const notWorse = y.needCap >= x.needCap && y.rate >= x.rate - FULL_MARK_MARGIN;
    const better = y.needCap > x.needCap || y.rate > x.rate + FULL_MARK_MARGIN;
    return notWorse && better;
  }

  // 両軸: 値軸の問題に、枚数軸の最善と、候補の中のパレート最適な答え（front）を加える
  function bothProblemFor(p) {
    const problem = Object.assign({}, p.problem, { axis: 'both' });
    const samples = problemSamples(problem);
    const cands = [];
    const seen = new Set();
    const add = (dons, order) => {
      const key = dons.join(',') + '|' + order.join(',');
      if (seen.has(key)) return;
      seen.add(key);
      const pat = Lethal.evaluatePattern(problem.attackers, dons, order, problem.opp);
      const c = countSummary(problem, pat);
      cands.push({ dons: dons.slice(), order: order.slice(), need: c.need, needCap: c.needCap, rate: Lethal.successRate(pat.seq, problem.opp, samples).rate });
    };
    add(problem.best.dons, problem.best.order);
    const lethal = p.results.filter((r) => r.lethalPotential);
    for (const r of lethal) {
      if (r.unknown.stage !== 2) continue;
      add(r.dons, indexOrder(r.unknown.bestSeq));
      add(r.dons, indexOrder(r.bestOrder.seq));
    }
    lethal.slice().sort((a, b) => b.handBest - a.handBest).slice(0, 5).forEach((r) => {
      add(r.dons, indexOrder(r.bestOrder.seq));
      add(r.dons, indexOrder(r.unknown.bestSeq));
    });
    const bestValue = cands.reduce((m, c) => (c.rate > m.rate || (c.rate === m.rate && c.needCap > m.needCap) ? c : m));
    const bestCount = cands.reduce((m, c) => (c.needCap > m.needCap || (c.needCap === m.needCap && c.rate > m.rate) ? c : m));
    // 値軸の最善は、候補の中で成功率が最も高いもの（solveUnknown の最善と同じサンプル集合で比べている）
    problem.best = { dons: bestValue.dons, order: bestValue.order, rate: bestValue.rate };
    problem.countBest = { dons: bestCount.dons, order: bestCount.order, need: bestCount.need };
    problem.front = cands.filter((x) => !cands.some((y) => y !== x && dominates(y, x)));
    problem.split = bestCount.rate <= bestValue.rate - SPLIT_MARGIN && bestValue.needCap < bestCount.needCap;
    return { ok: p.ok && problem.split, problem };
  }

  /** 同期版（テスト用） */
  function generateProblem(kind, settings, rng) {
    const gen = generateProblemSteps(kind, settings, rng);
    let x;
    while (!(x = gen.next()).done);
    return x.value;
  }

  /** 問題の配り方・順番どおりのアタック列 */
  function attackSeq(problem, dons, order) {
    const p = Lethal.evaluatePattern(problem.attackers, dons || problem.dons, order || problem.order, problem.opp);
    return p.seq;
  }

  /* ===================== アタック側 ===================== */

  // 問題作成時の最善解と同じサンプル集合（solveUnknown の第2段階と同じシード・枚数）
  function problemSamples(problem) {
    return Lethal.drawSamples(problem.deck, null, problem.opp.hand, problem.opp.life, UNKNOWN_OPTS.n2, problem.seed + 1);
  }

  /**
   * アタック側の答えを採点する
   * @param dons  アタッカーごとのドン!!の枚数
   * @param order アタックする順のアタッカーの添字
   */
  // 答えの形の確かめ（誤りがあればメッセージ、なければ null）
  function answerError(problem, dons, order) {
    const n = problem.attackers.length;
    if (!Array.isArray(dons) || dons.length !== n || dons.some((d) => !Number.isInteger(d) || d < 0)) {
      return 'ドン!!の枚数は0以上の整数で入れてください。';
    }
    const used = dons.reduce((a, b) => a + b, 0);
    if (used > problem.don) return `ドン!!を配りすぎています（${used}枚 / 配れるのは${problem.don}枚）。`;
    const sorted = (order || []).slice().sort((a, b) => a - b);
    if (sorted.length !== n || !sorted.every((v, i) => v === i)) {
      return `順番には 1〜${n} の番号を重複なく入れてください。`;
    }
    return null;
  }

  function scoreAttack(problem, dons, order) {
    const err = answerError(problem, dons, order);
    if (err) return { error: err };
    const used = dons.reduce((a, b) => a + b, 0);
    const samples = problemSamples(problem);
    const mine = summarize(problem, Lethal.evaluatePattern(problem.attackers, dons, order, problem.opp), samples);
    const best = summarize(problem, Lethal.evaluatePattern(problem.attackers, problem.best.dons, problem.best.order, problem.opp), samples);
    let score;
    if (mine.rate >= best.rate - FULL_MARK_MARGIN) score = 100;
    else score = Math.min(100, Math.round((mine.rate / best.rate) * 100));
    return {
      score,
      donUsed: used,
      aboveBest: mine.rate > best.rate + 0.005,
      mine,
      best,
    };
  }

  function summarize(problem, p, samples) {
    const s = Lethal.successRate(p.seq, problem.opp, samples);
    return Object.assign(countSummary(problem, p), { rate: s.rate, ci: s.ci });
  }

  // 枚数軸の値（最悪ケースの必要手札）
  function countSummary(problem, p) {
    const need = p.lethalPotential ? p.withLife.hand : 0; // 最悪ケースの必要手札
    return {
      pattern: p,
      lethal: p.lethalPotential,
      need,
      needCap: Math.min(need, problem.opp.hand + 1), // 確定（相手の手札+1枚）で頭打ち
      // リーサルライン: 相手の手札がこの枚数以下なら（中身にかかわらず）確定。-1 なら0枚でも確定しない
      line: p.lethalPotential ? need - 1 : -1,
      guaranteed: p.lethalPotential && need > problem.opp.hand,
    };
  }

  /** 枚数軸の採点: 点数 = 自分の必要枚数 ÷ 最善の必要枚数 × 100（どちらも相手の手札+1枚で頭打ち） */
  function scoreCount(problem, dons, order) {
    const err = answerError(problem, dons, order);
    if (err) return { error: err };
    const cb = problem.countBest;
    const mine = countSummary(problem, Lethal.evaluatePattern(problem.attackers, dons, order, problem.opp));
    const best = countSummary(problem, Lethal.evaluatePattern(problem.attackers, cb.dons, cb.order, problem.opp));
    const score = best.needCap > 0 ? Math.min(100, Math.round((mine.needCap / best.needCap) * 100)) : 0;
    return { score, donUsed: dons.reduce((a, b) => a + b, 0), aboveBest: mine.needCap > best.needCap, mine, best };
  }

  /**
   * 両軸の採点: 2つの点数と総合の判定
   * verdict: 'best'（両方の軸で最善）| 'count' / 'value'（どの候補にも支配されない。その軸寄り）| 'improve'
   */
  function scoreBoth(problem, dons, order) {
    const value = scoreAttack(problem, dons, order);
    if (value.error) return value;
    const count = scoreCount(problem, dons, order);
    const me = { needCap: count.mine.needCap, rate: value.mine.rate };
    const bestCount = count.mine.needCap >= count.best.needCap;
    const bestValue = value.mine.rate >= value.best.rate - FULL_MARK_MARGIN;
    let verdict;
    if (!value.mine.lethal) verdict = 'improve';
    else if (bestCount && bestValue) verdict = 'best';
    else if ((problem.front || []).some((y) => dominates(y, me))) verdict = 'improve';
    else if (bestCount) verdict = 'count';
    else if (bestValue) verdict = 'value';
    else {
      const countGap = 1 - me.needCap / count.best.needCap;
      const valueGap = value.best.rate > 0 ? 1 - me.rate / value.best.rate : 1;
      verdict = countGap <= valueGap ? 'count' : 'value';
    }
    // 総合の判定に合わせて、各軸の最善（表示用）の成功率・必要枚数も返す
    const samples = problemSamples(problem);
    const countBestRate = Lethal.successRate(count.best.pattern.seq, problem.opp, samples).rate;
    return { verdict, value, count, countBestRate };
  }

  const ABILITIES = [
    { key: 'double', label: 'ダブルアタック' },
    { key: 'banish', label: 'バニッシュ' },
    { key: 'unblockable', label: 'ブロックされない' },
  ];

  /**
   * 効果ごとの寄与: 同じ配り方・順番で、その効果だけを外した場合と比べた成功率の差
   * @returns [{index, name, ability, label, rate(効果あり), without(効果なし), diff}]
   */
  function abilityEffects(problem, dons, order) {
    const samples = problemSamples(problem);
    const rateOf = (attackers) => {
      const p = Lethal.evaluatePattern(attackers, dons, order, problem.opp);
      return Lethal.successRate(p.seq, problem.opp, samples).rate;
    };
    const base = rateOf(problem.attackers);
    const out = [];
    problem.attackers.forEach((a, i) => {
      for (const ab of ABILITIES) {
        if (!a[ab.key]) continue;
        const changed = problem.attackers.map((x, j) => (j === i ? Object.assign({}, x, { [ab.key]: false }) : x));
        const without = rateOf(changed);
        out.push({ index: i, name: a.name, ability: ab.key, label: ab.label, rate: base, without, diff: base - without });
      }
    });
    return out;
  }

  /**
   * どんな手札なら守られるか: ライフから引くカードがカウンターでない場合に、
   * 相手が守り切れる最小の手札の組み合わせ（各種類の枚数がすべて以下になる別の組み合わせでは守れないもの）
   * @returns {list: [[c1, c2, e3, e4], ...], total} 枚数の少ない順
   */
  function defendingHands(problem, dons, order, limit) {
    const seq = Lethal.evaluatePattern(problem.attackers, dons, order, problem.opp).seq;
    const H = problem.opp.hand;
    const deck = problem.deck || DECK;
    const cap = [0, deck.c1 || 0, deck.c2 || 0, deck.e3 || 0, deck.e4 || 0];
    const lifeSeq = new Array(problem.opp.life).fill(0);
    const survivors = [];
    for (let c1 = 0; c1 <= Math.min(H, cap[1]); c1++)
      for (let c2 = 0; c2 <= Math.min(H - c1, cap[2]); c2++)
        for (let e3 = 0; e3 <= Math.min(H - c1 - c2, cap[3]); e3++)
          for (let e4 = 0; e4 <= Math.min(H - c1 - c2 - e3, cap[4]); e4++) {
            const hand = [H - c1 - c2 - e3 - e4, c1, c2, e3, e4];
            if (Lethal.canSurvive(seq, problem.opp, hand, lifeSeq)) survivors.push([c1, c2, e3, e4]);
          }
    const le = (x, y) => x.every((v, i) => v <= y[i]);
    const minimal = survivors.filter((x) => !survivors.some((y) => y !== x && le(y, x) && y.some((v, i) => v !== x[i])));
    minimal.sort((x, y) => x.reduce((a, b) => a + b, 0) - y.reduce((a, b) => a + b, 0) || y[1] - x[1]);
    return { list: minimal.slice(0, limit || 8), total: minimal.length };
  }

  /* ===================== 相手側 ===================== */

  /**
   * 手札 hand 枚で生き残れる守り方のうち、使う手札の合計が最少のもの（なければ null）
   * ドン!!は早いアタックから使えるだけ使う（1枚につき手札1枚を節約でき、早く節約するほど途中の手札に余裕が出る）
   */
  function minDefense(seq, opp, hand) {
    const L = opp.life, B = opp.blockers || 0;
    const n = seq.length;
    let best = null;
    const path = new Array(n);
    function dfs(i, dmg, blk, donLeft, cur, used) {
      if (best && used >= best.used) return;
      if (i === n) { best = { used, steps: path.slice() }; return; }
      const a = seq[i];
      if (a.passesFree) {
        path[i] = { attack: a, act: 'free', cards: 0, don: 0, before: cur, after: cur };
        return dfs(i + 1, dmg, blk, donLeft, cur, used);
      }
      // カウンター（手札が少ないほど良いので先に試す価値は低いが、最少枚数の探索のため全部試す）
      const c = Lethal.cardsExact(a.r, donLeft, 0);
      if (c && c.cards <= cur) {
        path[i] = { attack: a, act: 'counter', cards: c.cards, don: c.don, before: cur, after: cur - c.cards };
        dfs(i + 1, dmg, blk, donLeft - c.don, cur - c.cards, used + c.cards);
      }
      if (dmg < L) {
        const tk = Math.min(a.damage, L - dmg); // 実際に減るライフ（残りライフまで）
        const gain = a.banish ? 0 : tk;
        path[i] = { attack: a, act: 'take', taken: tk, cards: 0, don: 0, before: cur, after: cur + gain };
        dfs(i + 1, dmg + tk, blk, donLeft, cur + gain, used);
      }
      if (blk < B && !a.unblockable) {
        path[i] = { attack: a, act: 'block', cards: 0, don: 0, before: cur, after: cur };
        dfs(i + 1, dmg, blk + 1, donLeft, cur, used);
      }
    }
    dfs(0, 0, 0, opp.activeDon || 0, hand, 0);
    return best;
  }

  /**
   * 相手側の答えを1手ずつ確かめる
   * @param answers アタック順に [{act: 'take'|'block'|'counter', cards, don}]
   */
  function simulateDefense(problem, answers) {
    const seq = attackSeq(problem);
    const opp = problem.opp;
    let dmg = 0, blk = 0, donUsed = 0, cur = opp.hand, used = 0;
    const steps = [];
    const fail = (i, reason) => ({ ok: false, failAt: i, reason, steps, cardsUsed: used });
    for (let i = 0; i < seq.length; i++) {
      const a = seq[i];
      const ans = answers[i] || {};
      const before = cur;
      if (a.passesFree) {
        steps.push({ attack: a, act: 'free', cards: 0, don: 0, before, after: cur });
        continue;
      }
      if (ans.act === 'take') {
        const lifeBefore = opp.life - dmg;
        if (lifeBefore <= 0) {
          steps.push({ attack: a, act: 'lose', cards: 0, don: 0, before, after: cur });
          return fail(i, `${i + 1}回目: ライフ0の状態でダメージを受けたので負け。`);
        }
        // ダブルアタックでも、減るライフは残りライフまで（ライフ1なら1枚減ってライフ0になるだけ）
        const tk = Math.min(a.damage, lifeBefore);
        dmg += tk;
        if (!a.banish) cur += tk;
        steps.push({ attack: a, act: 'take', taken: tk, cards: 0, don: 0, before, after: cur });
      } else if (ans.act === 'block') {
        if (a.unblockable) return fail(i, `${i + 1}回目: このアタックは「ブロックされない」のでブロックできない。`);
        if (blk >= (opp.blockers || 0)) return fail(i, `${i + 1}回目: ブロッカーが足りない（ブロッカーは${opp.blockers || 0}体）。`);
        blk++;
        steps.push({ attack: a, act: 'block', cards: 0, don: 0, before, after: cur });
      } else if (ans.act === 'counter') {
        const cards = Number(ans.cards), don = Number(ans.don || 0);
        if (!Number.isInteger(cards) || cards < 1 || !Number.isInteger(don) || don < 0) {
          return fail(i, `${i + 1}回目: カウンターの枚数（1以上）とドン!!の枚数（0以上）を整数で入れてください。`);
        }
        if (don > cards) return fail(i, `${i + 1}回目: ドン!!は出すカード1枚につき1枚までです（${cards}枚に対してドン!!${don}枚）。`);
        if (donUsed + don > (opp.activeDon || 0)) {
          return fail(i, `${i + 1}回目: アクティブなドン!!が足りない（残り${(opp.activeDon || 0) - donUsed}枚）。`);
        }
        if (cards > cur) return fail(i, `${i + 1}回目: 手札が足りない（残り${cur}枚で${cards}枚は出せない）。`);
        const value = 2000 * (cards - don) + 4000 * don;
        if (value < a.reqValue) {
          return fail(i, `${i + 1}回目: +${a.reqValue.toLocaleString('ja-JP')}が必要なのに、${cards}枚${don ? `（ドン!!${don}枚）` : ''}では最大+${value.toLocaleString('ja-JP')}しか出せない。`);
        }
        donUsed += don; cur -= cards; used += cards;
        steps.push({ attack: a, act: 'counter', cards, don, before, after: cur });
      } else {
        return fail(i, `${i + 1}回目: 対応（受ける／ブロック／カウンター）を選んでください。`);
      }
    }
    return { ok: true, failAt: -1, reason: '', steps, cardsUsed: used };
  }

  /** 相手側の答えを採点する（生き残れなければ0点） */
  function scoreDefense(problem, answers) {
    const sim = simulateDefense(problem, answers);
    const min = problem.min || minDefense(attackSeq(problem), problem.opp, problem.opp.hand);
    let score = 0;
    if (sim.ok) score = sim.cardsUsed === 0 ? 100 : Math.min(100, Math.round((min.used / sim.cardsUsed) * 100));
    return { score, sim, min };
  }

  /* ===================== 成績 ===================== */

  const emptyRecord = () => ({ n: 0, perfect: 0, sum: 0, recent: [] });
  // attack: アタック側（値軸）、count: アタック側（枚数軸）、defense: 相手側、both: 両軸の判定の回数
  const emptyStats = () => ({ attack: emptyRecord(), count: emptyRecord(), defense: emptyRecord(), both: { n: 0, best: 0, partial: 0, improve: 0 } });

  /** 保存された成績に、後から増えた項目（count／both）を補う */
  function normalizeStats(saved) {
    const s = emptyStats();
    if (!saved || typeof saved !== 'object') return s;
    for (const k of Object.keys(s)) if (saved[k] && typeof saved[k] === 'object') s[k] = Object.assign(s[k], saved[k]);
    return s;
  }

  /** 両軸の判定を数える */
  function recordVerdict(stats, verdict) {
    const b = stats.both;
    b.n++;
    if (verdict === 'best') b.best++;
    else if (verdict === 'improve') b.improve++;
    else b.partial++;
    return stats;
  }

  function recordScore(stats, kind, score) {
    const s = stats[kind];
    s.n++; s.sum += score;
    if (score === 100) s.perfect++;
    s.recent.push(score);
    if (s.recent.length > 10) s.recent.shift();
    return stats;
  }

  const api = {
    generateProblem, generateProblemSteps, attackSeq, scoreAttack, scoreCount, scoreBoth, defendingHands, abilityEffects,
    minDefense, simulateDefense, scoreDefense, emptyStats, normalizeStats, recordScore, recordVerdict, DECK, CHAR_POWER, MAX_DON,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Practice = api;
})(this);
