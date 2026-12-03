@echo off
title Zoro Academy - Online (leave this window open)
cd /d "%~dp0"
python server.py --online || py server.py --online
pause
