export default {
  fetch(request, env) {
    return env.EXCHANGE.fetch(request);
  },
};
