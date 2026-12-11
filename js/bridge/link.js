// 연결 흉내: 한 태블릿 안에서 심판과 팀원 사이 메시지를 늦게 전한다 (태블릿 ↔ 중계 서버 한 번 = latency).
// 웹소켓처럼 같은 길(보내는 쪽 → 받는 쪽)의 메시지는 보낸 차례대로 온다. 흔들림(jitter)이 있으면 뒤 메시지가 앞 메시지를 기다린다.
// 메시지는 JSON 으로 한 번 바꿔서 보낸다: 진짜 연결과 같이, 보낸 뒤 고친 것이 받는 쪽에 새지 않는다.
export class FakeLink {
  constructor({ latencyMs = 0, jitter = 0.3, random = Math.random } = {}) {
    this.latency = latencyMs / 1000;
    this.jitter = jitter;
    this.random = random;
    this.now = 0;
    this.queue = [];      // { at, to, from, text }
    this.lastAt = {};     // 길마다 마지막 도착 시각
    this.handlers = {};   // id → (from, message)
    this.ids = [];        // 팀원 id ('*' 로 보낼 때)
  }

  attach(id, handler, member = true) {
    this.handlers[id] = handler;
    if (member) this.ids.push(id);
  }

  delay() { return this.latency * (1 + this.jitter * (this.random() * 2 - 1)); }

  // hops: 몇 번 건너는가 (팀원끼리는 중계를 거쳐 2번)
  post(from, to, message, hops) {
    const text = JSON.stringify(message);
    const targets = to === '*' ? this.ids.filter((id) => id !== from) : [to];
    for (const target of targets) {
      const route = `${from}>${target}`;
      let at = this.now;
      for (let i = 0; i < hops; i++) at += this.delay();
      at = Math.max(at, this.lastAt[route] ?? 0);
      this.lastAt[route] = at;
      this.queue.push({ at, to: target, from, text });
    }
  }

  // 시계를 앞으로 돌리고 도착한 메시지를 전한다
  advance(deltaSeconds) {
    this.now += deltaSeconds;
    if (!this.queue.length) return;
    const due = this.queue.filter((item) => item.at <= this.now).sort((a, b) => a.at - b.at);
    if (!due.length) return;
    this.queue = this.queue.filter((item) => item.at > this.now);
    for (const item of due) this.handlers[item.to]?.(item.from, JSON.parse(item.text));
  }
}
