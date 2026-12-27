@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Can cai Node.js 22 truoc: https://nodejs.org & pause & exit /b 1)
node infra\run.mjs %*
if "%~1"=="" pause
