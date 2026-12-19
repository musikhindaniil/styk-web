function createOnboarding(getTracks, pauseMix) {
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
  const topics = document.getElementById('coachTopics');
  const example = document.getElementById('coachPractice');
  const waiting = document.getElementById('coachWait');
  const practicePlay = document.getElementById('practicePlay');
  const practiceVoice = document.getElementById('practiceVoice');
  const practiceBalance = document.getElementById('practiceBalance');
  const overview = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  let route = [];
  let quick = false;
  let firstImport = false;
  let triedExample = false;
  let practiceStep = 0;
  let voiceEnabled = false;
  let audioContext, previewBuffers, previewSources = [], gains = [];
  let previewRevision = 0;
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

  function preparationText() {
    const tracks = getTracks();
    const pending = tracks.findIndex(track => track.processing || !['ok', 'error', 'source', 'empty'].includes(track.status));
    if (pending < 0) {
      if (!tracks.length) return '';
      if (tracks.some(track => track.status === 'source') && visible(get('#autoBuild'))) return 'Запустите автомэшап, когда будете готовы.';
      return tracks.some(track => track.status === 'error') ? 'Проверьте файл с ошибкой.' : 'Добавьте вторую песню, чтобы собрать мэшап.';
    }
    const status = tracks[pending].processing || tracks[pending].status;
    if (status.startsWith('Загружаю модель')) return 'Первый запуск: скачивается модель.';
    if (/^(Готовлю модель|Подготавливаю модель)/.test(status)) return 'Подготавливаем модель.';
    if (status.startsWith('Разделяю партии')) return 'Разделяем на партии: дорожка '+(pending+1)+' из '+tracks.length+'.';
    return 'Подготавливаем ваши песни.';
  }

  function updateWaiting() {
    const ready = firstTwoRows().length >= 2;
    waiting.hidden = !firstImport || triedExample || ready || !getTracks().length;
    const message = preparationText();
    if (!waiting.hidden) setText('#coachWaitStatus', message);
    if (example.open) {
      const status = get('#practiceOwnStatus');
      status.hidden = !message && !ready;
      setText('#practiceOwnStatus', ready ? 'Ваш мэшап готов к прослушиванию.' : message);
      setText('#practiceOwn', ready ? 'К моим песням' : getTracks().length ? 'К обработке' : 'Добавить свои песни');
    } else if (firstImport && ready && position < 0 && !get('dialog[open]')) {
      firstImport = false;
      remember();
      startRoute([1], true);
    }
  }

  function setText(selector, value) {
    const node = get(selector);
    if (node.textContent !== value) node.textContent = value;
  }

  function stepInfo() {
    const [first, second = first] = firstTwoRows();
    const inFirst = selector => first?.querySelector(selector);
    const inSecond = selector => second?.querySelector(selector);
    switch (route[position]) {
      case 1:
        return { target: get('#play'), title: quick ? 'Ваш мэшап готов' : 'Услышьте сочетание',
          text: quick ? 'Нажмите «Слушать», чтобы услышать сочетание своих песен.' : 'Запустите микс. «Пауза» оставляет позицию, а «Стоп» возвращает к началу.' };
      case 2:
        return { target: inFirst('.parts button'), title: 'Выберите партии первой песни',
          text: 'Подсвеченные партии звучат в миксе. Попробуйте оставить «Вокал» и «Ударные».' };
      case 3:
        return { target: inSecond('.parts > button:nth-child(3)'), title: 'Добавьте бас и остальные инструменты',
          text: 'На B оставьте «Бас» и «Остальное». Кнопка «Музыка» включает ещё и ударные, а они уже звучат на A.' };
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
        return { target: visible(get('#tempoApply')) ? get('#tempoApply') : get('#tempoRecommendation'), title: 'Сверьте темп',
          text: '«Подогнать» меняет скорость дорожек под общий BPM. Если темп уже выровнен, попробуйте изменить BPM микса. Неизвестный BPM можно ввести в настройках дорожки.' };
      case 8:
        return { target: inSecond('.signal canvas') || inSecond('canvas'), title: 'Найдите нужное место на волне',
          text: document.body.classList.contains('console')
            ? 'Нажмите на волну, чтобы услышать микс с этого места. Вертикальная линия показывает, где сейчас играет звук.'
            : 'Нажмите на волну, чтобы выбрать начало фрагмента. Вертикальная линия отмечает выбранное место.' };
      case 9: {
        if(visible(inSecond('.draggableWave')))return {target:inSecond('.draggableWave'),title:'Сдвиньте любую дорожку',
          text:'Тяните волну влево или вправо, чтобы изменить момент вступления. Проверьте результат кнопкой «Слушать переход». Вернуть прежнее время можно кнопкой «Отменить».'};
        const field = inSecond('[data-coach-field="a"]');
        return { target: visible(field) ? field : inSecond('summary'), title: 'Поправьте первую долю',
          text: 'Если голос входит чуть раньше или позже бита, сдвиньте начало одной дорожки и снова послушайте стык.' };
      }
      case 10:
        return { target: get('#len'), title: 'Выберите длину фрагмента',
          text: 'Начните с 30 секунд. Для более длинного микса выберите минуту или задайте длину вручную.' };
      case 11:
        return { target: get('#save'), title: 'Сохраните свой мэшап',
          text: 'Когда результат нравится, откройте «Сохранить». Готовый WAV можно скачать на устройство или загрузить на Google Диск.' };
    }
  }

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
    const restoreFocus = panel.contains(document.activeElement);
    document.body.classList.remove('coach-active');
    position = -1;
    route = [];
    quick = false;
    anchorKey = '';
    panel.hidden = ring.hidden = true;
    describe(null);
    const dialogSkip = get('#coachModalSkip');
    if (dialogSkip) dialogSkip.hidden = true;
    if (restoreFocus) {
      const fallback = visible(focusBefore) ? focusBefore : restart;
      fallback.focus({preventScroll: true});
    }
    refresh();
  }

  function startRoute(steps, isQuick = false) {
    focusBefore = document.activeElement;
    route = steps.filter(step => step !== 3 || firstTwoRows().length >= 2);
    position = 0;
    quick = isQuick;
    anchorKey = '';
    focusTitle = !isQuick;
    document.body.classList.add('coach-active');
    refresh();
  }

  function offerOnFirstImport() {
    if (seen || firstImport) return;
    firstImport = true;
    triedExample = false;
    refresh();
  }

  function openHelp() {
    close();
    if (!firstTwoRows().length) {
      openExample();
      return;
    }
    if (!topics.open) topics.showModal();
  }

  function changeStep(delta) {
    if (position < 0) return;
    if (delta > 0 && position === route.length - 1) {
      close();
      return;
    }
    position = Math.max(0, Math.min(route.length - 1, position + delta));
    focusTitle = true;
    refresh();
  }

  const practiceCopy = [
    ['Послушайте основу','Нажмите «Слушать пример». Это короткий музыкальный фрагмент.'],
    ['Добавьте вокал','Включите «Вокал», чтобы услышать вторую партию поверх музыки.'],
    ['Поменяйте баланс','Подвиньте ползунок в сторону голоса или музыки и послушайте разницу.']
  ];

  function drawPractice() {
    const [heading, instruction] = practiceCopy[practiceStep];
    setText('#practiceStep', 'Пример · '+(practiceStep+1)+' из '+practiceCopy.length);
    setText('#coachPracticeTitle', heading);
    setText('#practiceInstruction', instruction);
    practiceVoice.hidden = practiceStep === 0;
    get('#practiceBalanceLabel').hidden = practiceStep < 2;
    get('#practiceBack').disabled = practiceStep === 0;
    setText('#practiceNext', practiceStep === practiceCopy.length-1 ? 'Готово' : 'Далее');
    practiceVoice.setAttribute('aria-pressed', String(voiceEnabled));
  }

  function openExample() {
    if (example.open) return;
    if (firstImport) triedExample = true;
    if (topics.open) topics.close();
    practiceStep = 0;
    voiceEnabled = false;
    practiceBalance.value = 50;
    get('#practiceError').hidden = true;
    drawPractice();
    example.showModal();
    refresh();
  }

  function updatePracticeLevels() {
    if (!gains.length) return;
    const mix = Number(practiceBalance.value) / 100;
    const target = voiceEnabled ? [1-mix, mix] : [1, 0];
    gains.forEach((gain,i) => gain.gain.setTargetAtTime(target[i],audioContext.currentTime,.025));
  }

  function stopPractice() {
    previewRevision++;
    for (const source of previewSources) {
      source.stop();
      source.disconnect();
    }
    for (const gain of gains) gain.disconnect();
    previewSources = [];
    gains = [];
    practicePlay.disabled = false;
    setText('#practicePlay','Слушать пример');
  }

  async function togglePractice() {
    if (previewSources.length) { stopPractice(); return; }
    const version = ++previewRevision;
    practicePlay.disabled = true;
    setText('#practicePlay','Готовим пример…');
    get('#practiceError').hidden = true;
    try {
      const AudioEngine = window.AudioContext || window.webkitAudioContext;
      if (!AudioEngine) throw new Error('AudioContext unavailable');
      audioContext ||= new AudioEngine();
      pauseMix();
      const resume = audioContext.resume();
      previewBuffers ||= Promise.all(['music','voice'].map(async name=>{
        const response=await fetch(new URL('./demo/practice/'+name+'.m4a',document.baseURI));
        if (!response.ok) throw new Error('Practice audio unavailable');
        return audioContext.decodeAudioData(await response.arrayBuffer());
      })).catch(error=>{ previewBuffers = null; throw error; });
      const [,buffers] = await Promise.all([resume,previewBuffers]);
      if (version!==previewRevision||!example.open) return;
      const loopEnd=Math.min(...buffers.map(buffer=>buffer.duration));
      const start=audioContext.currentTime+.04;
      const mix=Number(practiceBalance.value)/100;
      const initial=voiceEnabled?[1-mix,mix]:[1,0];
      previewSources=buffers.map((buffer,i)=>{
        const source=audioContext.createBufferSource();
        const gain=audioContext.createGain();
        gain.gain.value=initial[i];
        gains.push(gain);
        source.buffer=buffer;
        source.loop=true;
        source.loopEnd=loopEnd;
        source.connect(gain).connect(audioContext.destination);
        source.start(start);
        return source;
      });
      setText('#practicePlay','Остановить пример');
    } catch {
      if (version===previewRevision) {
        get('#practiceError').hidden=false;
        setText('#practiceError','Не удалось открыть учебный звук. Нажмите «Слушать пример» ещё раз.');
        setText('#practicePlay','Слушать пример');
      }
    } finally {
      if (version===previewRevision) practicePlay.disabled=false;
    }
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
    updateWaiting();
    if (position < 0) return;
    const modalSkip = get('#coachModalSkip');
    if (modalSkip) modalSkip.hidden = !get('#driveDialog[open]');
    if (get('dialog[open]')) {
      ring.hidden = panel.hidden = true;
      describe(null);
      return;
    }
    if (!firstTwoRows().length) { close(); return; }
    if ([6,7,10].includes(route[position]) && !get('#mixSettings').hidden) get('#mixSettings').open=true;
    const step = stepInfo();
    const stepTarget = step.target;
    const target = visible(stepTarget) ? stepTarget : null;
    panel.hidden = false;
    stepLabel.hidden = quick || route.length===1;
    stepLabel.textContent = 'Шаг ' + (position + 1) + ' из ' + route.length;
    if (title.textContent !== step.title) title.textContent = step.title;
    if (text.textContent !== step.text) text.textContent = step.text;
    back.disabled = position === 0;
    next.textContent = position === route.length-1 ? 'Готово' : 'Далее';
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
    if (frame || (position < 0 && !firstImport && !example.open)) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      update();
    });
  }

  get('#coachTry').addEventListener('click', openExample);
  get('#coachDismissWait').addEventListener('click', () => {
    firstImport=false;
    waiting.hidden=true;
    remember();
  });
  get('#coachOpenPractice').addEventListener('click', openExample);
  document.querySelectorAll('[data-close-coach-dialog]').forEach(button => {
    button.addEventListener('click',()=>button.closest('dialog').close());
  });
  topics.querySelectorAll('[data-coach-topic]').forEach(button=>{
    button.addEventListener('click',()=>{
      const topic=button.dataset.coachTopic;
      topics.close();
      startRoute(topic==='all'?overview:topic.split(',').map(Number));
    });
  });
  example.addEventListener('close',()=>{
    stopPractice();
    refresh();
  });
  get('#practiceOwn').addEventListener('click',()=>{
    example.close();
    if (!getTracks().length) get('[data-coach="choose"]')?.focus({preventScroll:true});
  });
  get('#practiceBack').addEventListener('click',()=>{
    if (practiceStep>0) { practiceStep--; drawPractice(); }
  });
  get('#practiceNext').addEventListener('click',()=>{
    if (practiceStep===practiceCopy.length-1) example.close();
    else { practiceStep++; drawPractice(); }
  });
  practicePlay.addEventListener('click',togglePractice);
  practiceVoice.addEventListener('click',()=>{
    voiceEnabled=!voiceEnabled;
    drawPractice();
    updatePracticeLevels();
  });
  practiceBalance.addEventListener('input',()=>{
    voiceEnabled=true;
    drawPractice();
    updatePracticeLevels();
  });
  get('#play').addEventListener('click',()=>{if(quick)close();});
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
  return {openHelp, offerOnFirstImport, refresh};
}
