class EventHub {
  clients;
  visible;
  constructor(visible) {
    this.clients = /* @__PURE__ */ new Set();
    this.visible = visible;
  }
  subscribe(res, actor) {
    const client = { res, actor: actor || null };
    this.clients.add(client);
    return () => {
      this.clients.delete(client);
    };
  }
  publish(event) {
    const type = event.type || "message";
    const frame = `event: ${type}
data: ${JSON.stringify(event)}

`;
    for (const client of this.clients) {
      const allow = type === "heartbeat" || (this.visible ? this.visible(client.actor, event) : Boolean(client.actor));
      if (!allow) continue;
      try {
        client.res.write(frame);
      } catch {
        this.clients.delete(client);
      }
    }
  }
  heartbeat() {
    this.publish({ type: "heartbeat", at: (/* @__PURE__ */ new Date()).toISOString() });
  }
}
export {
  EventHub
};
