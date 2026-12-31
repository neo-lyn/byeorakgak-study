@echo off
chcp 65001 >nul
setlocal
pushd "%~dp0" || goto fail
where node >nul 2>&1 || (
  echo Node.js를 설치한 뒤 다시 실행해 주세요.
  goto fail
)
node -e "const min=require('./package.json').engines.node.slice(2),[v,pre]=process.versions.node.split('-'),order=v.localeCompare(min,'en',{numeric:true}); if(order<0 || (order===0 && pre)){console.error('Node.js '+min+' 이상을 설치해 주세요.');process.exit(1)}" || goto fail
node --disable-warning=ExperimentalWarning scripts\start.ts --open
if errorlevel 1 goto fail
popd
exit /b 0
:fail
pause
exit /b 1
