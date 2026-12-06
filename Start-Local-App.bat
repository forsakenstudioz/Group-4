@echo off
title Zoro Academy - Local app (leave this window open)
cd /d "%~dp0"
python server.py --app || py server.py --app
pause
