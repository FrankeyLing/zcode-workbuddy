;(() => {
  'use strict'
  const $ = (id) => document.getElementById(id)
  const num = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
  const number = (n) => (Number.isFinite(n) ? num.format(n) : '—')
  const validTime = (ms) => Number.isFinite(ms) && ms > 0 && Number.isFinite(new Date(ms).getTime())
  const pad = (n) => String(n).padStart(2, '0')
  function date(ms, full = false) {
    if (!validTime(ms)) return ''
    const d = new Date(ms)
    const year = full || d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() + '年' : ''
    return (
      year + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
    )
  }
  const el = (tag, cls = '', content) => {
    const node = document.createElement(tag)
    if (cls) node.className = cls
    if (content != null) node.textContent = String(content)
    return node
  }
  const button = (cls, label, action) => {
    const n = el('button', cls, label)
    n.type = 'button'
    n.addEventListener('click', action)
    return n
  }
  const svg = (name) => {
    const ns = 'http://www.w3.org/2000/svg'
    const icon = document.createElementNS(ns, 'svg')
    const use = document.createElementNS(ns, 'use')
    icon.setAttribute('aria-hidden', 'true')
    use.setAttribute('href', '#i-' + name)
    icon.append(use)
    return icon
  }
  let data = null,
    catalogOpen = false,
    busy = false,
    pending = false
  let confirmId = null,
    loginUntil = 0,
    loginTimer = 0,
    lastFetch = 0,
    messageTimer = 0
  let loginEpoch = 0,
    loginQueue = Promise.resolve(),
    loginCommand = ''
  const current = () =>
    data?.accounts.find((a) => a.id === data.activeId) ?? data?.accounts.find((a) => a.selected)
  const selected = (a) => current()?.id === a.id
  const isBusy = () => busy || pending
  function status(message = '', duration = 0) {
    clearTimeout(messageTimer)
    $('message').textContent = message
    $('message').hidden = !message
    if (message && duration) messageTimer = setTimeout(() => status(), duration)
  }
  function failure(error) {
    const message = error instanceof Error ? error.message : String(error || '连接失败，请稍后刷新。')
    $('error').querySelector('p').textContent = message.slice(0, 230)
    $('error').hidden = false
    if (!data) {
      $('active-name').textContent = '尚未连接'
      $('checkin-info').textContent = '暂时无法读取签到状态'
      $('updated').textContent = '可点右上角的刷新按钮重试。'
    }
  }
  function controls() {
    const active = current()
    $('refresh').disabled = isBusy()
    $('refresh').classList.toggle('running', busy)
    $('add').disabled = isBusy()
    $('login-wait').hidden = !pending
    $('reopen-login').disabled = $('cancel-login').disabled = !pending || !!loginCommand
    $('reopen-login').textContent = loginCommand === 'reopenLogin' ? '正在打开…' : '重新打开登录页'
    $('cancel-login').textContent = loginCommand === 'cancelLogin' ? '正在取消…' : '取消登录'
    $('checkin').disabled = isBusy() || !active?.canCheckin || !!active.checked
    $('auto').disabled = isBusy() || !data
    $('active').disabled = !data
    for (const b of $('accounts').querySelectorAll('button'))
      b.disabled = isBusy() || b.getAttribute('aria-current') === 'true'
  }
  function drawExpiry() {
    const item = data?.expiry
    const row = $('expiry')
    row.hidden = !validTime(item?.at)
    if (row.hidden) return
    const left = item.at - Date.now(),
      soon = left <= 72 * 3600000,
      urgent = left <= 24 * 3600000
    const amount = Number.isFinite(item.amount) ? number(item.amount) + ' 积分' : '最近一批积分'
    row.className = urgent ? 'urgent' : soon ? 'soon' : ''
    let when = date(item.at)
    if (left <= 0) when += ' 已过期，请刷新余额'
    else if (soon) {
      const minutes = Math.ceil(left / 60000)
      const duration = minutes < 60 ? minutes + ' 分钟' : Math.ceil(minutes / 60) + ' 小时'
      when += ' 到期，剩余约 ' + duration
    } else when += ' 到期'
    row.querySelector('span').textContent = amount + ' · ' + when
    row.title = date(item.at, true)
  }
  function drawCredits() {
    const active = current()
    $('active-name').textContent =
      data.active || active?.name || (data.accounts.length ? '选择账号' : '添加账号')
    $('active').title = '查看账号列表'
    $('balance').textContent = number(data.balance)
    drawExpiry()
    $('batch-count').textContent = data.packages.length ? String(data.packages.length) : ''
    const packages = [...data.packages].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))
    $('packages').replaceChildren(
      ...packages.map((item) => {
        const row = el('li', 'package')
        const name = el('div', '', item.name || '积分')
        name.append(el('div', 'muted', date(item.at, true) || '未提供日期'))
        row.append(name, el('span', 'num', number(item.remain)))
        return row
      })
    )
    if (!packages.length) $('packages').append(el('li', 'empty', '暂无积分批次记录'))
    $('checkin-info').textContent =
      data.checkin ||
      (active?.checked
        ? '今天已签到'
        : active?.checked === false
          ? '今天尚未签到'
          : active
            ? '暂未获取签到状态'
            : '请先添加账号')
    $('checkin').textContent = active?.checked ? '已签到' : '签到'
    $('auto').setAttribute('aria-checked', String(!!data.auto))
    $('auto-note').textContent = active?.enterprise
      ? '企业账号不参加签到'
      : active?.canCheckin === false
        ? '授权完成后，自动签到才会对当前账号生效。'
        : data.auto
          ? '客户端运行时会为全部已授权的个人账号签到'
          : '适用于全部已授权的个人账号'
  }
  function drawAccounts() {
    $('account-count').textContent = String(data.accounts.length)
    const list = $('accounts')
    list.replaceChildren()
    if (!data.accounts.length) {
      list.append(el('li', 'empty', '添加账号后就可以查看余额和签到状态。'))
      return
    }
    for (const [index, a] of data.accounts.entries()) {
      const chosen = selected(a)
      const name = a.name || '账号 ' + (index + 1)
      const row = el('li', 'account-row' + (chosen ? ' chosen' : ''))
      const line = el('div', 'account')
      const pick = button('pick', '', () => request('select', { id: a.id }))
      pick.title = chosen ? name : '切换到 ' + name
      pick.setAttribute('aria-current', String(chosen))
      const avatar = el('span', 'avatar')
      avatar.setAttribute('aria-hidden', 'true')
      avatar.append(chosen ? svg('check') : Array.from(name.trim())[0]?.toUpperCase() || '·')
      const label = el('span', 'identity')
      const note = a.checked ? '已签到' : a.checked === false && a.canCheckin ? '未签到' : ''
      label.append(
        el('span', 'name', name),
        el('span', 'small', (chosen ? '使用中' : '切换账号') + (note ? ' · ' + note : ''))
      )
      const credit = chosen ? (data.balance ?? a.balance) : a.balance
      const amount = el('span', 'amount', number(credit))
      amount.title = Number.isFinite(credit) ? '剩余 ' + number(credit) + ' 积分' : '暂无积分读数'
      pick.append(avatar, label, amount)
      line.append(pick)
      if (a.removable && !chosen) {
        const remove = button('icon remove', '', () => {
          confirmId = confirmId === a.id ? null : a.id
          drawAccounts()
          list.querySelector('.cancel')?.focus()
        })
        remove.title = '移除 ' + name
        remove.setAttribute('aria-label', remove.title)
        remove.append(svg('close'))
        line.append(remove)
      }
      row.append(line)
      if (a.removable && !chosen && confirmId === a.id) {
        const question = el('div', 'confirm')
        question.append(el('p', '', '移除“' + name + '”后，下次使用这个账号时需要重新登录。'))
        const actions = el('div', 'confirm-actions')
        actions.append(
          button('cancel', '取消', () => {
            confirmId = null
            drawAccounts()
          }),
          button('danger', '确认移除', () => {
            confirmId = null
            request('remove', { id: a.id })
          })
        )
        question.append(actions)
        row.append(question)
      }
      list.append(row)
    }
    controls()
  }
  const busyLabels = {
    idle: '🚀 空闲',
    normal: '正常',
    busy: '轻微拥堵',
    congested: '极度拥堵',
    unavailable: '不可用',
  }
  const levels = {
    off: '关闭',
    minimal: '最低',
    low: '低',
    medium: '中',
    high: '高',
    xhigh: '极高',
    max: '最高',
  }
  function drawModels() {
    const models = data?.models ?? []
    $('model-count').textContent = models.length ? String(models.length) : ''
    const q = $('filter').value.trim().toLowerCase().replaceAll('×', 'x')
    const list = $('models')
    list.replaceChildren()
    for (const m of models) {
      const activity =
        (typeof m.badge === 'string' ? m.badge : '') || (m.id === 'hy4.1-flash-paid' ? '付费' : '')
      const load = busyLabels[m.busy] || ''
      const name = String(m.name || m.id)
      const words = [name, m.id, activity, m.images ? '视觉 图片' : '', load]
        .join(' ')
        .toLowerCase()
        .replaceAll('×', 'x')
      if (q && !words.includes(q)) continue
      const match = name.match(/(?:^|\s|·)([x×]\s*\d+(?:\.\d+)?)(?=\s|$|·)/i)
      const title = match
        ? name
            .replace(match[1], '')
            .replace(/[ ·]+$/, '')
            .trim()
        : name
      const item = el('li', 'model')
      const head = el('div', 'model-top')
      head.append(el('strong', '', title || m.id))
      if (match) head.append(el('span', 'rate', match[1]))
      item.append(head)
      if (title !== m.id) item.append(el('div', 'small', m.id))
      const tags = el('div', 'labels')
      if (activity) {
        const tone = /免费/.test(activity)
          ? 'red'
          : /折扣|优惠|减免/.test(activity)
            ? 'green'
            : /优先|限时/.test(activity)
              ? 'gold'
              : 'blue'
        tags.append(el('span', 'tag ' + tone, activity))
      }
      if (m.images) tags.append(el('span', 'tag', '视觉'))
      if (load)
        tags.append(
          el(
            'span',
            'tag ' + ({ idle: 'green', busy: 'gold', congested: 'red', unavailable: 'red' }[m.busy] || ''),
            load
          )
        )
      if (tags.childElementCount) item.append(tags)
      item.append(
        el(
          'div',
          'capacity',
          '上下文 ' + number(m.contextWindow) + ' · 最大输出 ' + number(m.maxTokens) + ' token'
        )
      )
      const steps = Array.isArray(m.levels) ? m.levels.map((s) => levels[s] || s) : []
      if (steps.length) item.append(el('div', 'small', '思考强度　' + steps.join('、')))
      list.append(item)
    }
    const count = list.childElementCount
    $('matches').textContent = (q ? '匹配 ' : '共 ') + count + ' 个模型'
    if (!count) list.append(el('li', 'empty', q ? '没有匹配的模型' : '暂无目录，请点右上角刷新。'))
  }
  function render(value) {
    if (!value || typeof value !== 'object' || !Array.isArray(value.accounts))
      throw new Error('本机服务没有返回账号列表，请刷新。')
    data = {
      ...value,
      packages: Array.isArray(value.packages) ? value.packages : [],
      models: Array.isArray(value.models) ? value.models : [],
    }
    if (!data.accounts.some((a) => a.id === confirmId)) confirmId = null
    drawCredits()
    drawAccounts()
    drawModels()
    $('notice').textContent = data.notice || ''
    $('notice').hidden = !data.notice
    $('updated').textContent = validTime(data.updated) ? '更新于 ' + date(data.updated) : '尚无更新时间'
    $('updated').title = date(data.updated, true)
    lastFetch = Date.now()
  }
  function call(action, payload = {}) {
    if (typeof window.wb?.call !== 'function') throw new Error('面板尚未连接到 WorkBuddy 服务，请刷新。')
    return window.wb.call(action, payload)
  }
  function endLogin() {
    clearTimeout(loginTimer)
    loginEpoch++
    pending = false
    loginCommand = ''
    status()
    $('error').hidden = true
    controls()
  }
  function nextPoll(epoch) {
    clearTimeout(loginTimer)
    loginTimer = setTimeout(() => loginStep('loginStatus', epoch), 3000)
  }
  function loginStep(action, epoch = loginEpoch) {
    if (!pending || epoch !== loginEpoch) return
    const poll = action === 'loginStatus'
    if (!poll) {
      if (loginCommand) return
      loginCommand = action
      $('error').hidden = true
      controls()
    }
    // Serialize commands with the single polling loop. A completed login invalidates queued work.
    loginQueue = loginQueue.then(async () => {
      if (!pending || epoch !== loginEpoch) return
      try {
        if (poll && Date.now() > loginUntil) {
          endLogin()
          failure(new Error('等待登录超时，请重新添加账号。'))
          return
        }
        const reply = await call(action, {})
        if (epoch !== loginEpoch) return
        if (action === 'cancelLogin' && reply?.cancelled === true) {
          endLogin()
          status('已取消登录。', 3000)
          return
        }
        if (reply?.pending === false || reply?.done === true) {
          endLogin()
          await request('overview')
          if (reply.notice) status(reply.notice)
          return
        }
        if (action === 'cancelLogin' || reply?.pending !== true) throw new Error()
        if (poll) nextPoll(epoch)
        else status('已请求 Edge 重新打开登录页。', 3500)
      } catch {
        if (epoch !== loginEpoch) return
        if (poll) endLogin()
        failure(
          new Error(
            poll
              ? '无法确认登录状态，请刷新账号列表。'
              : action === 'cancelLogin'
                ? '暂时无法取消登录，请重试。'
                : '无法重新打开登录页，请检查 Edge 后重试。'
          )
        )
      } finally {
        if (!poll && epoch === loginEpoch) loginCommand = ''
        controls()
      }
    })
  }
  async function request(action, payload = {}, quiet = false) {
    if (isBusy()) return
    busy = true
    if (!quiet) $('error').hidden = true
    controls()
    try {
      const value = await call(action, payload)
      if (action === 'login' && value?.pending) {
        pending = true
        loginUntil = Date.now() + 600000
        status()
        controls()
        $('login-wait').scrollIntoView?.({ block: 'nearest' })
        nextPoll(++loginEpoch)
        return
      }
      if (action === 'login') render(await call('overview', {}))
      else render(value)
      if (!quiet) $('error').hidden = true
      if (action === 'select' && data.activeId !== payload.id)
        throw new Error('当前账号没有切换成功，请刷新后重试。')
      if (action === 'remove' && data.accounts.some((a) => a.id === payload.id))
        throw new Error('此账号仍在列表中，请刷新后核对。')
      if (action === 'auto' && !!data.auto !== payload.enabled)
        throw new Error('自动签到设置未保存，请重试。')
      if (action === 'select') status('已切换到 ' + (data.active || current()?.name || '所选账号'), 3500)
      if (action === 'remove') status('已移除账号。', 3000)
      if (action === 'checkin' && data.checkin) status(data.checkin, 3500)
    } catch (e) {
      failure(action === 'login' ? new Error('无法开始登录，请检查 Edge 和 WorkBuddy 服务后重试。') : e)
    } finally {
      busy = false
      controls()
    }
  }
  function tab(model) {
    catalogOpen = model
    $('overview').hidden = model
    $('catalog').hidden = !model
    $('account-tab').setAttribute('aria-pressed', String(!model))
    $('model-tab').setAttribute('aria-pressed', String(model))
    $('refresh').title = model ? '刷新模型目录' : '刷新余额和账号'
    $('refresh').setAttribute('aria-label', $('refresh').title)
    if (model && !data?.models.length) request('catalog')
  }
  $('account-tab').addEventListener('click', () => tab(false))
  $('model-tab').addEventListener('click', () => tab(true))
  $('refresh').addEventListener('click', () => request(catalogOpen ? 'catalog' : 'refresh'))
  $('checkin').addEventListener('click', () => request('checkin'))
  $('auto').addEventListener('click', () => request('auto', { enabled: !data?.auto }))
  $('add').addEventListener('click', () => request('login'))
  $('reopen-login').addEventListener('click', () => loginStep('reopenLogin'))
  $('cancel-login').addEventListener('click', () => loginStep('cancelLogin'))
  $('active').addEventListener('click', () => {
    if (!data?.accounts.length) {
      $('add').focus()
      return
    }
    $('account-section').scrollIntoView({ block: 'nearest' })
    const next = $('accounts').querySelector('.pick:enabled')
    ;(next || $('account-heading')).focus({ preventScroll: true })
  })
  $('dismiss').addEventListener('click', () => {
    $('error').hidden = true
  })
  $('filter').addEventListener('input', drawModels)
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && confirmId) {
      confirmId = null
      drawAccounts()
    }
  })
  function tick() {
    if (document.hidden || isBusy() || confirmId) return
    drawExpiry()
    if (Date.now() - lastFetch >= 60000) request('overview', {}, true)
  }
  const interval = setInterval(tick, 30000)
  document.addEventListener('visibilitychange', tick)
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) {
      loginEpoch++
      clearInterval(interval)
      clearTimeout(loginTimer)
      clearTimeout(messageTimer)
    }
  })
  request('overview')
})()
