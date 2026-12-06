@echo off
title CTS Hub - Local app (leave this window open)
cd /d "%~dp0"
python server.py --app || py server.py --app
pause
