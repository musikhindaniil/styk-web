function createOnboarding(getTracks) {
  const preference = 'styk.onboarding.real-mix.v1';
  const panel = document.getElementById('coach');
  const ring = document.getElementById('coachRing');
  const stepLabel = document.getElementById('coachStep');
  const title = document.getElementById('coachTitle');
  const text = document.getElementById('coachText');
  const back = document.getElementById('coachBack');
  const next = document.getElementById('coachNext');
  const locate = document.getElementById('coachLocate');
  const restart = document.getElementById('tour');
  const rows = document.getElementById('rows');
  let position = -1;
  let seen = false;
  let frame = 0;
  let anchorKey = '';
  let describedTarget = null;
  let previousDescription = null;
  let focusBefore = null;
  let focusTitle = false;
  try { seen = Boolean(localStorage.getItem(preference)); } catch {}

  const get = selector => document.querySelector(selector);
  const visible = node => Boolean(node && node.getClientRects().length);

  function firstTwoRows() {
    return getTracks().flatMap((track, index) =>
      track.status === 'ok' ? [rows.children[index]] : []
    ).slice(0, 2);
  }

  function prepare() {
    const tracks = getTracks();
    const picking = get('[data-coach="choose"]');
    const add = get('[data-coach="add"]');
    const auto = get('#autoBuild');
    if (firstTwoRows().length >= 2) {
      return { target: get('#play'), title: 'Две песни готовы',
        text: 'В первой дорожке оставим голос, а во второй — музыку. Нажмите «Далее», чтобы начать.' };
    }
    if (!tracks.length) {
      return { target: picking, title: 'Добавьте две песни',
        text: 'Выберите песню с голосом и ещё одну для музыкального фона. Можно добавить их сразу.', waiting: true };
    }
    if (visible(auto) && !auto.disabled) {
      return { target: auto, title: 'Соберите первый мэшап',
        text: 'Нажмите «Собрать автоматически», чтобы подготовить короткий фрагмент из ваших песен.', waiting: true };
    }
    const pending = tracks.findIndex(track => track.processing || !['ok', 'error', 'source'].includes(track.status));
    if (pending >= 0) {
      return { target: rows.children[pending]?.querySelector('.trackStatus') || rows.children[pending],
        title: 'Готовим партии', text: 'Разделяем песню на голос, ударные, бас и остальные инструменты. Обработка продолжится, если закрыть подсказки.', waiting: true };
    }
    const failed = tracks.findIndex(track => track.status === 'error');
    if (failed >= 0 && tracks.length >= 3) {
      return { target: rows.children[failed], title: 'Замените файл с ошибкой',
        text: 'Причина указана на дорожке. Уберите этот файл и добавьте другой.', waiting: true };
    }
    return { target: add, title: 'Добавьте ещё одну песню',
      text: 'Для мэшапа нужно две дорожки. Добавьте ещё одну через эту кнопку.', waiting: true };
  }

  function stepInfo() {
    const [first, second] = firstTwoRows();
    const inFirst = selector => first?.querySelector(selector);
    const inSecond = selector => second?.querySelector(selector);
    switch (position) {
      case 0:
        return prepare();
      case 1:
        return { target: get('#play'), title: 'Услышьте сочетание',
          text: 'Запустите микс. «Пауза» оставляет позицию, а «Стоп» возвращает к началу.' };
      case 2:
        return { target: inFirst('.parts button'), title: 'Оставьте голос первой песни',
          text: 'Подсвеченные партии звучат в миксе. Оставьте «Вокал» включённым и попробуйте выключить лишние партии.' };
      case 3:
        return { target: inSecond('.parts > button:nth-child(5)'), title: 'Добавьте музыку второй песни',
          text: '«Музыка» включает ударные, бас и остальные инструменты. Попробуйте убрать «Ударные», если биты мешают друг другу.' };
      case 4:
        return { target: inSecond('[data-coach="solo"]') || inSecond('.line button:nth-of-type(2)'), title: 'Послушайте дорожку отдельно',
          text: 'Соло оставляет слышимой только эту дорожку. Нажмите ту же кнопку ещё раз, чтобы вернуть обе.' };
      case 5:
        return { target: inFirst('[data-coach-field="vol"]') || inFirst('.parts input'), title: 'Сбалансируйте громкость',
          text: 'Если голос теряется, поднимите его громкость или чуть убавьте вторую дорожку.' };
      case 6:
        return { target: get('#tempo'), title: 'Задайте общий темп',
          text: 'BPM — число ударов в минуту. Измените общий темп и послушайте, как меняется ощущение от микса.' };
      case 7:
        return { target: inSecond('input[type="checkbox"]'), title: 'Привяжите песню к темпу',
          text: 'Включите «В темп» у второй дорожки, чтобы она следовала общему BPM. Сравните звучание с исходной скоростью.' };
      case 8:
        return { target: inSecond('canvas'), title: 'Найдите нужное место на волне',
          text: document.body.classList.contains('console')
            ? 'Нажмите на волну, чтобы услышать микс с этого места. Вертикальная линия показывает, где сейчас играет звук.'
            : 'Нажмите на волну, чтобы выбрать начало фрагмента. Вертикальная линия отмечает выбранное место.' };
      case 9: {
        const field = inSecond('[data-coach-field="a"]');
        return { target: visible(field) ? field : inSecond('summary'), title: 'Поправьте первую долю',
          text: 'Если голос входит чуть раньше или позже бита, сдвиньте начало одной дорожки и снова послушайте стык.' };
      }
      case 10:
        return { target: get('#len'), title: 'Выберите длину фрагмента',
          text: 'Начните с 8 тактов, чтобы быстро услышать один проход. Для более длинной фразы попробуйте 16 тактов.' };
      case 11:
        return { target: get('#save'), title: 'Сохраните свой мэшап',
          text: 'Когда результат нравится, откройте «Сохранить микс». Готовый WAV можно скачать на устройство или загрузить на Google Диск.' };
    }
  }

  const last = 11;
  function remember() {
    seen = true;
    try { localStorage.setItem(preference, 'done'); } catch {}
  }

  function describe(target) {
    if (target === describedTarget) return;
    if (describedTarget) {
      if (previousDescription === null) describedTarget.removeAttribute('aria-describedby');
      else describedTarget.setAttribute('aria-describedby', previousDescription);
    }
    describedTarget = target;
    previousDescription = target?.getAttribute('aria-describedby') ?? null;
    if (target) target.setAttribute('aria-describedby', [previousDescription, 'coachText'].filter(Boolean).join(' '));
  }

  function close() {
    if (position < 0) return;
    remember();
    const restoreFocus = panel.contains(document.activeElement);
    document.body.classList.remove('coach-active');
    position = -1;
    anchorKey = '';
    panel.hidden = ring.hidden = true;
    describe(null);
    const dialogSkip = get('#coachModalSkip');
    if (dialogSkip) dialogSkip.hidden = true;
    if (restoreFocus) {
      const fallback = visible(focusBefore) ? focusBefore : restart;
      fallback.focus({preventScroll: true});
    }
  }

  function start(manual = true) {
    if (position >= 0 || (!manual && seen)) return;
    focusBefore = document.activeElement;
    document.body.classList.add('coach-active');
    focusTitle = manual;
    position = firstTwoRows().length >= 2 ? 1 : 0;
    refresh();
  }

  function changeStep(delta) {
    const step = stepInfo();
    if (delta > 0 && step?.waiting) return;
    if (delta > 0 && position === last) {
      close();
      return;
    }
    position = Math.max(0, Math.min(last, position + delta));
    focusTitle = true;
    refresh();
  }

  function box(node, styles) {
    Object.assign(node.style, styles);
  }

  function place(target) {
    const viewport = window.visualViewport;
    const edge = 12;
    const leftEdge = (viewport?.offsetLeft || 0) + edge;
    const topEdge = (viewport?.offsetTop || 0) + edge;
    const rightEdge = leftEdge + (viewport?.width || innerWidth) - edge * 2;
    const bottomEdge = topEdge + (viewport?.height || innerHeight) - edge * 2;
    const fit = (value, min, max) => Math.max(min, Math.min(value, max));
    box(panel, { width: Math.min(350, rightEdge - leftEdge) + 'px', maxHeight: (bottomEdge - topEdge) + 'px' });

    const rect = target?.getBoundingClientRect();
    const onScreen = rect && rect.right > leftEdge && rect.left < rightEdge && rect.bottom > topEdge && rect.top < bottomEdge;
    locate.hidden = !target || Boolean(onScreen);
    ring.hidden = !onScreen;
    if (!onScreen) {
      box(panel, { left: leftEdge + 'px', top: 'auto', bottom: 'max(12px, env(safe-area-inset-bottom))' });
      return;
    }

    const x = Math.max(2, rect.left - 5);
    const y = Math.max(2, rect.top - 5);
    const right = Math.min(innerWidth - 2, rect.right + 5);
    const bottom = Math.min(innerHeight - 2, rect.bottom + 5);
    box(ring, { left: x + 'px', top: y + 'px', width: right - x + 'px', height: bottom - y + 'px' });

    const gap = 12;
    const w = panel.offsetWidth, h = panel.offsetHeight;
    let left = fit(rect.left, leftEdge, rightEdge - w);
    let top;
    if (bottomEdge - bottom >= h + gap) top = bottom + gap;
    else if (y - topEdge >= h + gap) top = y - gap - h;
    else if (rightEdge - right >= w + gap) {
      left = right + gap;
      top = fit(y, topEdge, bottomEdge - h);
    } else if (x - leftEdge >= w + gap) {
      left = x - gap - w;
      top = fit(y, topEdge, bottomEdge - h);
    } else {
      const roomBelow = bottomEdge - bottom - gap, roomAbove = y - topEdge - gap;
      const room = Math.max(roomAbove, roomBelow);
      if (room >= 105) {
        panel.style.maxHeight = room + 'px';
        top = roomBelow >= roomAbove ? bottom + gap : topEdge;
      } else top = fit(bottom + gap, topEdge, bottomEdge - h);
    }
    box(panel, { left: left + 'px', top: top + 'px', bottom: 'auto' });
  }

  function update() {
    if (position < 0) return;
    const modalSkip = get('#coachModalSkip');
    if (modalSkip) modalSkip.hidden = !get('#driveDialog[open]');
    if (get('dialog[open]')) {
      ring.hidden = panel.hidden = true;
      describe(null);
      return;
    }
    if (position > 0 && firstTwoRows().length < 2) position = 0;
    const step = stepInfo();
    const stepTarget = step.target;
    const target = visible(stepTarget) ? stepTarget : null;
    panel.hidden = false;
    stepLabel.textContent = 'Шаг ' + (position + 1) + ' из ' + (last + 1);
    if (title.textContent !== step.title) title.textContent = step.title;
    if (text.textContent !== step.text) text.textContent = step.text;
    back.disabled = position === 0;
    next.disabled = Boolean(step.waiting);
    next.textContent = position === last ? 'Готово' : 'Далее';
    const key = position + ':' + step.title;
    if (key !== anchorKey) {
      anchorKey = key;
      target?.scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'});
    }
    describe(target);
    place(target);
    if (focusTitle) {
      focusTitle = false;
      title.focus({preventScroll: true});
    }
  }

  function refresh() {
    if (position < 0 || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      update();
    });
  }

  back.addEventListener('click', () => changeStep(-1));
  next.addEventListener('click', () => changeStep(1));
  document.getElementById('coachSkip').addEventListener('click', () => close());
  get('#coachModalSkip')?.addEventListener('click', () => close());
  locate.addEventListener('click', () => {
    stepInfo().target?.scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'});
    refresh();
  });
  document.addEventListener('keydown', event => {
    if (position >= 0 && event.key === 'Escape' && !get('dialog[open]')) {
      event.preventDefault();
      close();
    }
  });
  window.addEventListener('scroll', refresh, {passive: true, capture: true});
  window.addEventListener('resize', refresh);
  window.visualViewport?.addEventListener('resize', refresh);
  window.visualViewport?.addEventListener('scroll', refresh);
  const dialogs = new MutationObserver(refresh);
  document.querySelectorAll('dialog').forEach(dialog => dialogs.observe(dialog, {attributes: true, attributeFilter: ['open']}));
  return {start, refresh, close};
}
