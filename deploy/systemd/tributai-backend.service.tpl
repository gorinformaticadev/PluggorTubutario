[Unit]
Description=TributAI Backend API (NestJS)
After=network-online.target ollama.service
Wants=network-online.target

[Service]
Type=simple
User=tributai
Group=tributai
WorkingDirectory=@@APP_DIR@@/backend
EnvironmentFile=@@CONFIG_DIR@@/backend.env
Environment=HOME=@@INSTALL_DIR@@/data
ExecStart=@@NODE_BIN@@ dist/main.js
Restart=on-failure
RestartSec=5
TimeoutStopSec=20
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
ReadWritePaths=@@INSTALL_DIR@@/data @@INSTALL_DIR@@/logs @@INSTALL_DIR@@/backups

[Install]
WantedBy=multi-user.target
