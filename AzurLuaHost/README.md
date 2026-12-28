# AzurLua 宿主和安装程序

源代码来自 horizon8964 的 AzurLua 0.2.19，使用 [MIT 许可](LICENSE)。此处使用 [CarolBcsi/AzurLua 的固定版本](https://github.com/CarolBcsi/AzurLua/tree/4098b9e6c9483b303d014a309934343ffdd0b3ce)。工具箱随附的宿主为本项目编译的修改版。

`native/vm.cpp` 和 `native/vm.hpp` 移除了启动和逐帧回调共用的 100 毫秒计时检查。普通 Lua 报错仍交由原有逻辑处理。回调在游戏主线程执行，死循环仍会阻塞游戏。

## 重新构建

常规工具箱构建直接使用 `Desktop/bridge` 中的组件。需要重建宿主或安装程序时，在 Windows x64 的 Visual Studio 2022 开发人员 PowerShell 中从仓库根目录执行以下命令。需要 MSVC、Windows SDK、.NET Framework 4.8、Python 3 和 Git。

```powershell
git clone -c core.autocrlf=false https://github.com/CarolBcsi/AzurLua.git obj/azurlua-4098b9e
git -C obj/azurlua-4098b9e checkout --detach 4098b9e6c9483b303d014a309934343ffdd0b3ce
.\AzurLuaHost\Build.ps1
```

测试使用空模组目录。第一个回调等待 160 毫秒，再执行一段有限循环，随后检查第二帧与常规报错处理。加 `-Baseline` 可用原版源码复现超时，预期回调测试失败。

1. 校验并复制 `obj/AzurLuaHost/AzurLuaHost.0.2.2.dll` 到 `Desktop/bridge/runtime-template/`，同步更新 `association.cjs` 的宿主校验值。保留上一版校验值用于识别可升级的便携副本。
2. 运行 `.\AzurLuaHost\BuildInstaller.ps1`。脚本在独立目录中调用上游构建流程，使用工具箱的宿主和管理组件，移除安装后自动接入官方启动器的步骤。
3. 将输出的 `AzurLua-0.2.19-Setup.exe` 复制到 `Desktop/bridge/`，同步更新 `azurlua-install.cjs` 的安装程序校验值。两个校验文件位于 `Desktop/resources/app/out/main/`。
4. 在已构建桌面运行文件的工程中运行 `node --test Tests/azurlua-install.cjs` 和 `node Tests/azurlua-startup.cjs`。测试仅使用独立目录和模拟游戏文件。
