module.exports = {
  apps: [{
    name: "bharat-connect-worker",
    cwd: __dirname,
    script: "./scripts/bharatConnectWorker.js",
    exec_mode: "fork",
    instances: 1,
    autorestart: true,
    restart_delay: 15000,
    kill_timeout: 60000,
    env: {
      NODE_ENV: "production",
      ENABLE_BACKGROUND_JOBS: "false",
      BHARAT_CONNECT_CONFIRM_WORKER: "true",
      BHARAT_CONNECT_SEND_ENABLED: "false",
    },
  }],
};
