/** Test double for lib/socket.js: records managers and lets tests push events/status. */
export const socketStub = {
  managers: [],
  create({ onStatus, onEvent }) {
    const manager = {
      started: false,
      stopped: false,
      start() {
        manager.started = true;
        onStatus('connected');
      },
      stop() {
        manager.stopped = true;
        onStatus('idle');
      },
      emit: (name, payload) => onEvent(name, payload),
      setStatus: (s) => onStatus(s),
    };
    socketStub.managers.push(manager);
    return manager;
  },
  get last() {
    return socketStub.managers.at(-1);
  },
  reset() {
    socketStub.managers.length = 0;
  },
};
