@echo off
title Zoro Academy - Phone mode (leave this window open)
cd /d "%~dp0"
python server.py --lan || py server.py --lan
pause
