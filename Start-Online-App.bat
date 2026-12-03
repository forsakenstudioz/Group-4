@echo off
title Zoro Academy - Online app (leave this window open)
cd /d "%~dp0"
python server.py --online --app || py server.py --online --app
pause
