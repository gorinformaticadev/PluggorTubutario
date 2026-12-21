[Unit]
Description=TributAI Frontend (Next.js)
After=network-online.target tributai-backend.service
Wants=network-online.target

[Service]
Type=simple
User=tributai
Group=tributai
WorkingDirectory=@@APP_DIR@@/frontend
EnvironmentFile=@@CONFIG_DIR@@/frontend.env
Environment=HOME=@@INSTALL_DIR@@/data
Environment=NEXT_TELEMETRY_DISABLED=1
ExecStart=@@NODE_BIN@@ node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3000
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
ReadWritePaths=@@INSTALL_DIR@@/logs

[Install]
WantedBy=multi-user.target
