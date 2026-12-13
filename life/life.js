// ===== /life/ 終活の料金シミュレーター =====
// 料金の根拠・計算方法は docs/pricing.md の「終活の料金」（2章・3章・5章）を参照。
(function () {
    const root = document.getElementById('life-sim');
    const resultEl = document.getElementById('life-sim-result');
    if (!root || !resultEl) return;

    // 単品の料金（税込）
    const ITEMS = {
        app: { label: 'アプリでの安否確認（1年分）', price: 7200 },
        mimamori: { label: '日常生活支援・見守り契約', price: 33000 },
        ninni: { label: '任意後見契約', price: 88000 },
        yuigon: { label: '公正証書遺言', price: 66000 },
        witness: { label: '証人2名', price: 22000 },
        shigo: { label: '死後事務委任契約', price: 88000 },
        zoyo: { label: '生前贈与契約書（オプション）', price: 44000 }
    };

    // セット（上から順に優先して適用）
    const SETS = [
        { name: 'おひとり様安心セット', price: 275000, card: 'life-plan-all', covers: ['mimamori', 'ninni', 'app', 'yuigon', 'witness', 'shigo'], requires: ['mimamori', 'ninni', 'yuigon', 'shigo'] },
        { name: '守る', price: 120000, card: 'life-plan-protect', covers: ['mimamori', 'ninni', 'app'], requires: ['mimamori', 'ninni'] },
        { name: '引き継ぐ', price: 160000, card: 'life-plan-after', covers: ['yuigon', 'witness', 'shigo'], requires: ['yuigon', 'shigo'] }
    ];

    // 公証人手数料の目安（2025年10月以降の額）
    const NOTARY = {
        ninni: 17200,   // 13,000円＋登記嘱託1,600円＋収入印紙2,600円
        mimamori: 13000,
        shigo: 6500,    // 基本手数料の半額（価額を算定できない場合の推測値）
        songen: 13000
    };

    // 遺産額の区分ごとの中間値（遺言の公証人手数料・遺言執行報酬の概算に使用）
    const ESTATE_MID = { le1000: 5000000, le3000: 20000000, le5000: 40000000, gt5000: 75000000 };

    // 実費の目安
    const FUNERAL = { direct: 300000, general: 1000000 };
    const BURIAL = { gousi: 100000, sankotsu: 150000, grave: 50000 };
    const CLEANUP = { 'rent-small': 80000, 'rent-mid': 250000, 'own-mansion': 300000, 'own-house': 600000 };

    // 質問の回答 → 必要な備え（answerがこの値のとき、その項目をプランに含める）
    const QUESTION_ITEMS = {
        help: { value: 'yes', item: 'app' },
        near: { value: 'no', item: 'mimamori' },
        money: { value: 'no', item: 'ninni' },
        after: { value: 'no', item: 'shigo' },
        will: { value: 'yes', item: 'yuigon' },
        zoyo: { value: 'yes', item: 'zoyo' }
    };
    const BASE_QUESTIONS = Object.keys(QUESTION_ITEMS);
    const RESERVE_QUESTIONS = ['home', 'funeral', 'burial', 'estate'];

    const answers = {};
    const selected = new Set();
    const choices = answers; // 預貯金の目安の計算でも同じ回答を使う
    const reserveBox = document.getElementById('life-sim-reserve');
    const errorEl = document.getElementById('life-sim-error');
    const introEl = document.getElementById('life-sim-intro');

    function syncSelected() {
        selected.clear();
        Object.entries(QUESTION_ITEMS).forEach(([q, rule]) => {
            if (answers[q] === rule.value) selected.add(rule.item);
        });
        // 死後事務の費用は預託金を受け取らず、遺言にもとづいて相続財産から精算する。
        // そのため死後事務委任には公正証書遺言（遺言執行者の指定）が欠かせない
        if (selected.has('shigo')) selected.add('yuigon');
        // 任意後見は判断能力が低下してから始まる契約。それまでの間、任意後見人となる者が
        // 見守りながら切れ目なく移行する（移行型）ため、日常生活支援・見守り契約もあわせて結ぶ
        if (selected.has('ninni')) selected.add('mimamori');
    }

    // 尊厳死宣言は、おひとり様が入院するときに必要な手続き。
    // 入院時に関わる「日常生活支援・見守り契約」「任意後見契約」に含める（単品の料金はなし）
    function includesSongen() {
        return selected.has('mimamori') || selected.has('ninni');
    }

    function needsReserve() {
        return selected.has('shigo') || selected.has('yuigon');
    }

    const yen = (n) => n.toLocaleString('ja-JP') + '円';
    const man = (n) => (n / 10000).toLocaleString('ja-JP', { maximumFractionDigits: 1 }) + '万円';

    function notaryBase(value) {
        const table = [
            [500000, 3000], [1000000, 5000], [2000000, 7000], [5000000, 13000], [10000000, 20000],
            [30000000, 26000], [50000000, 33000], [100000000, 49000]
        ];
        for (const [limit, fee] of table) if (value <= limit) return fee;
        return 49000 + Math.ceil((value - 100000000) / 50000000) * 15000;
    }

    function executorFee(base) {
        if (base <= 10000000) return 300000;
        if (base <= 30000000) return 150000 + base * 0.015;
        if (base <= 50000000) return 210000 + base * 0.013;
        if (base <= 100000000) return 310000 + base * 0.011;
        if (base <= 300000000) return 660000 + base * 0.0075;
        return 1260000 + base * 0.0055;
    }

    function computeFees() {
        const items = [...selected];
        if (items.includes('yuigon')) items.push('witness');

        const singleTotal = items.reduce((sum, key) => sum + ITEMS[key].price, 0);

        // 対象の契約をすべて選んでいるセットを優先。なければ、選んだ契約をいちばん多く含むセットをおすすめする
        let set = SETS.find(s => s.requires.every(key => items.includes(key)));
        let exact = Boolean(set);
        if (!set) {
            const scored = SETS
                .map(s => ({ s, hit: s.requires.filter(key => items.includes(key)).length }))
                .filter(x => x.hit > 0)
                .sort((a, b) => b.hit - a.hit || a.s.price - b.s.price);
            set = scored[0]?.s || null;
        }
        let withSet = singleTotal;
        let added = [];
        if (set) {
            const rest = items.filter(key => !set.covers.includes(key));
            withSet = set.price + rest.reduce((sum, key) => sum + ITEMS[key].price, 0);
            added = set.covers.filter(key => !items.includes(key) && key !== 'witness');
            // セットのほうが高くなる場合は、おすすめしない（押し売りしない）
            if (withSet >= singleTotal) {
                set = null;
                exact = false;
                withSet = singleTotal;
                added = [];
            }
        }

        let notary = 0;
        if (items.includes('yuigon')) {
            const estate = ESTATE_MID[choices.estate] || 20000000;
            notary += notaryBase(estate) + 13000 + 3000; // 遺言加算＋正本・謄本
        }
        items.forEach(key => { notary += NOTARY[key] || 0; });
        if (includesSongen()) notary += NOTARY.songen;

        return { items, singleTotal, set, exact, withSet, added, notary };
    }

    function computeReserve() {
        const { home, funeral, burial, estate } = choices;
        if (!home || !funeral || !burial || !estate) return null;
        const rent = home.startsWith('rent');

        let office = 0;
        if (selected.has('shigo')) {
            office += 350000 + 100000 + 55000; // 葬送一式＋諸手続き一式＋遺品整理の手配
            if (rent) office += 55000;          // 賃貸住宅の解約・明け渡し
        }
        if (selected.has('yuigon')) office += executorFee(ESTATE_MID[estate]);

        const actual = FUNERAL[funeral] + BURIAL[burial] + CLEANUP[home];
        const unpaid = 200000;
        const expert = rent ? 0 : 66000; // 不動産の名義変更登記（司法書士報酬。登録免許税は別途）
        const subtotal = office + actual + unpaid + expert;
        const reserve = subtotal * 0.2;
        const total = Math.ceil((subtotal + reserve) / 100000) * 100000;
        return { office, actual, unpaid, expert, reserve, total, rent };
    }

    function render() {
        introEl?.classList.remove('is-hidden');
        const introText = document.getElementById('life-sim-intro-text');

        if (selected.size === 0) {
            if (introText) introText.textContent = 'ご回答からは、いますぐ契約が必要な備えは見当たりませんでした。気になることが出てきたときに、いつでもお気軽にご相談ください。';
            showRecoCards([]);
            resultEl.innerHTML = '';
            resultEl.classList.remove('is-visible');
            showPlanCards();
            return;
        }

        const fees = computeFees();
        if (introText) {
            introText.textContent = 'ご回答をもとに、必要と思われる備えをまとめました。'
                + (includesSongen() ? '入院のときに必要となる尊厳死宣言は、日常生活支援・見守り契約と任意後見契約に含めています。' : '')
                + (selected.has('ninni') && answers.near !== 'no' ? '任意後見は判断能力が低下してから始まる契約のため、それまでの間も見守り、切れ目なく任意後見へ移れるよう、日常生活支援・見守り契約もあわせて含めています。' : '')
                + (selected.has('shigo') && answers.will !== 'yes' ? '亡くなった後の費用は遺言にもとづいて財産から精算するため、死後事務委任とあわせて公正証書遺言も含めています。' : '');
        }

        // 表示するカード：お得になるセット＋支える
        const cards = [];
        if (fees.set) cards.push(fees.set.card);
        // 支える：アプリでの安否確認、または日常生活支援・見守り契約を選び、セットに含まれない場合
        const setCovers = (key) => fees.set && fees.set.covers.includes(key);
        if ((selected.has('app') && !setCovers('app')) || (selected.has('mimamori') && !setCovers('mimamori'))) {
            cards.push('life-plan-support');
        }
        showRecoCards(cards);

        let html = '';

        // セットのほうが単品の合計より安い場合だけ、内訳とおすすめを表示する
        const order = Object.keys(ITEMS);
        const byOrder = (x, y) => order.indexOf(x) - order.indexOf(y);
        const covered = new Set(fees.set ? fees.set.covers : []);
        covered.add('app');
        const extras = fees.items.filter(key => !covered.has(key)).sort(byOrder);

        if (fees.set) {
            const lines = [...fees.items].sort(byOrder).map(key => {
                const note = (key === 'mimamori' || key === 'ninni') ? '（尊厳死宣言を含む）' : '';
                return `<li>${ITEMS[key].label}${note}：${yen(ITEMS[key].price)}</li>`;
            }).join('');
            html += '<p class="life-sim__result-title">契約時にかかる費用</p>'
                + `<ul class="life-sim__lines">${lines}</ul>`
                + `<p>単品の合計：<strong>${yen(fees.singleTotal)}</strong></p>`
                + '<p class="life-sim__reco">おすすめ！</p>'
                + `<p class="life-sim__set">「${fees.set.name}」なら <strong class="life-sim__amount">${yen(fees.set.price)}</strong>`
                + `<span class="life-sim__save">${yen(fees.singleTotal - fees.withSet)}お得</span></p>`;
            if (extras.length) {
                html += `<p class="life-sim__sub">このほかに必要な備え（${extras.map(key => ITEMS[key].label).join('・')}）を合わせると ${yen(fees.withSet)}です。</p>`;
            }
            if (fees.added.length) {
                html += `<p class="life-sim__sub">セットには、${fees.added.map(key => ITEMS[key].label).join('・')}も含まれます。</p>`;
            }
            if (fees.notary > 0) {
                html += `<p class="life-sim__sub">別途、公証人の手数料など：約${man(Math.round(fees.notary / 1000) * 1000)}</p>`;
            }
        }

        // カードに含まれない備え
        if (extras.length) {
            html += `<p class="life-sim__result-title">${cards.length ? 'このほかに必要な備え' : '必要な備え'}</p>`
                + '<ul class="life-sim__lines">'
                + extras.map(key => {
                    const note = (key === 'mimamori' || key === 'ninni') ? '（尊厳死宣言を含む）' : '';
                    return `<li>${ITEMS[key].label}${note}：${yen(ITEMS[key].price)}</li>`;
                }).join('')
                + '</ul>';
        }

        const reserve = needsReserve() ? computeReserve() : null;
        if (reserve) {
            html += '<p class="life-sim__reserve-link"><button type="button" class="life-sim__link" data-life-reserve>ご逝去後のために遺しておく預貯金の目安を見る</button></p>';
        }
        html += '<p class="life-sim__sub">いずれも目安です。公証人の手数料などの実費は別途かかります。正式な金額は、初回相談（無料）でお話を伺ったうえでお見積りいたします。</p>';

        resultEl.innerHTML = html;
        resultEl.classList.add('is-visible');
        if (reserve) {
            resultEl.querySelector('[data-life-reserve]')?.addEventListener('click', () => openReserveModal(reserve));
        }
        showPlanCards();
    }

    // 「ご逝去後のために遺しておく預貯金の目安」：内訳をモーダルで表示
    function openReserveModal(reserve) {
        const html = `<p>ご回答をもとにした目安は <strong>約${man(reserve.total)}</strong> です。</p>`
            + '<ul class="plan-card__list">'
            + (reserve.office ? `<li>当事務所の報酬（死後事務・遺言執行）：約${man(Math.round(reserve.office / 10000) * 10000)}</li>` : '')
            + `<li>葬儀社・納骨先・遺品整理業者への実費：約${man(reserve.actual)}</li>`
            + `<li>入院費・公共料金などの未払い分：約${man(reserve.unpaid)}</li>`
            + (reserve.expert ? `<li>不動産の名義変更登記（司法書士）：約${man(reserve.expert)}＋登録免許税</li>` : '')
            + `<li>予備費（20%）：約${man(Math.round(reserve.reserve / 10000) * 10000)}</li>`
            + '</ul>'
            + '<p>事前に預託金をお預かりすることはありません。ご逝去後の報酬と実費は、遺言にもとづき相続財産の中から精算するため、この金額を目安に預貯金を遺しておいていただくと安心です。</p>'
            + '<p>実際の金額は、契約時に葬儀社などの見積りをもとに個別に試算し、その後も年に1回程度見直します。</p>';
        if (typeof openModalHTML === 'function') openModalHTML('ご逝去後のために遺しておく預貯金の目安を見る', html);
    }

    // 「あなたにおすすめのプラン」の下に、おすすめのカード（.plan-card）を表示する
    function showRecoCards(planKeys) {
        const box = document.getElementById('life-sim-reco-card');
        if (!box) return;
        box.innerHTML = '';
        planKeys.forEach(key => {
            const src = document.querySelector(`#plan-types [data-plan="${key}"]`);
            if (!src) return;
            const card = src.cloneNode(true);
            card.classList.remove('animate-on-scroll');
            card.classList.add('visible');
            const open = () => {
                const html = document.getElementById(card.dataset.planSource)?.innerHTML || '';
                if (typeof openModalHTML === 'function') openModalHTML(card.dataset.planTitle, html);
            };
            card.addEventListener('click', open);
            card.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
            });
            box.appendChild(card);
        });
    }

    // プランの説明とカード（.plan-card）は、「プランを見る」を押した後に表示する
    function showPlanCards() {
        const planTypes = document.getElementById('plan-types');
        if (!planTypes) return;
        planTypes.classList.remove('is-hidden');
        planTypes.querySelectorAll('.animate-on-scroll').forEach(el => el.classList.add('visible'));
    }

    // 「個別の料金はこちら」：#life-price-list-detail（静的HTML）の中身をモーダルに表示
    function bindPriceList(scope) {
        scope.querySelectorAll('[data-life-price-list]').forEach(btn => {
            btn.addEventListener('click', () => {
                const html = document.getElementById('life-price-list-detail')?.innerHTML || '';
                if (typeof openModalHTML === 'function') openModalHTML('個別の料金', html);
            });
        });
    }
    bindPriceList(document);

    root.querySelectorAll('.life-sim__choice').forEach(btn => {
        btn.addEventListener('click', () => {
            const group = btn.dataset.group;
            answers[group] = btn.dataset.value;
            root.querySelectorAll(`.life-sim__choice[data-group="${group}"]`).forEach(b => {
                const on = b === btn;
                b.classList.toggle('is-selected', on);
                b.setAttribute('aria-pressed', String(on));
            });
            root.querySelector(`[data-q="${group}"]`)?.classList.remove('is-unanswered');
            syncSelected();
            reserveBox.classList.toggle('is-hidden', !needsReserve());
            // 回答を変えたら、表示中のプランは隠して「プランを見る」を押し直してもらう
            resultEl.classList.remove('is-visible');
            introEl?.classList.add('is-hidden');
        });
    });

    root.querySelector('[data-life-show-plan]')?.addEventListener('click', () => {
        const required = needsReserve() ? BASE_QUESTIONS.concat(RESERVE_QUESTIONS) : BASE_QUESTIONS;
        const missing = required.filter(q => !answers[q]);
        root.querySelectorAll('[data-q]').forEach(el => el.classList.toggle('is-unanswered', missing.includes(el.dataset.q)));
        if (missing.length) {
            errorEl.textContent = `まだ答えていない質問が${missing.length}つあります。すべての質問に答えるとプランが表示されます。`;
            root.querySelector(`[data-q="${missing[0]}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }
        errorEl.textContent = '';
        render();
        // 固定ヘッダーに見出しが隠れないよう、ヘッダーの高さ分ずらしてスクロールする
        const target = introEl || resultEl;
        const header = document.querySelector('.header');
        const offset = (header ? header.offsetHeight : 0) + 16;
        window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - offset, behavior: 'smooth' });
    });
})();
