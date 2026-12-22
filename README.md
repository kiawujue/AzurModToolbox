# 蓝色星原 Mod 管理器 · AzurModToolbox

**改编来源**　AzurModToolbox 基于 [MODULUS（模序）](https://github.com/modulus-dot) 的 [AzurFrameToolbox（蓝色星原画面工具箱）](https://github.com/modulus-dot/azurpromilia-toolbox) 修改，沿用其皮肤管理、创意工坊和画质功能，并整合了 [horizon8964](https://github.com/horizon8964) 的 AzurLuaModLoader。本项目为非官方改编版。

在一个窗口里管理《蓝色星原》的皮肤和 Lua 模组。可以单独选择要启用的内容，检查冲突和依赖，再从「开始游戏」联合启动。

**[下载 Windows x64 版](https://github.com/kiawujue/AzurModToolbox/releases/latest) · [界面介绍](#界面介绍) · [从源码构建](#从源码构建) · [反馈问题](https://github.com/kiawujue/AzurModToolbox/issues)**

## 首次使用

1. 在 Releases 的 **Assets** 下载 `AzurModToolbox-v1.0.7-win-x64.zip`。将整个压缩包解压到可写的本地 NTFS 目录。需要 Windows x64 和 .NET Framework 4.8。
2. 保持 `AzurModToolbox.exe` 和 `AzurModToolbox.dll` 在同一文件夹，双击 EXE。进入「设置 → 游戏与路径」确认客户端与启动器位置。
3. 在皮肤或 Lua 管理页导入模组，勾选要用的项目。仅使用 Mod 无需下载画质包。
4. 在「开始游戏」检查启用数量和依赖提示。使用 Lua 功能时，还要确认游戏已加载 AzurLua 并收到运行回执。

> **使用 AzurLua**
>
> 如果「外部入口自检」提示游戏缺少启动入口，请先使用原版 AzurLua 安装程序完成安装。管理器的「关联游戏」用于把已有入口关联到便携运行目录。操作前请关闭游戏和启动器。

## 界面介绍

[皮肤](#皮肤-mod-管理) · [Lua](#lua-mod-管理) · [启动](#开始游戏) · [工坊](#创意工坊) · [画质](#dlss-与帧生成) · [组件](#画质组件) · [设置](#设置)

截图中的本地模组、冲突、路径和依赖提示为使用示例。发布包不含这些示例模组。

### 皮肤 Mod 管理

点击「导入 Mod」选择文件夹或压缩包，也可以切换到「角色一览」查找皮肤。两个皮肤覆盖同一资源时，右下角会显示冲突名称和资源哈希，勾选状态保持不变。显示异常时可手动停用其中一个，再点「重载皮肤」应用当前选择。「刷新」只重新读取列表。

![皮肤管理列表与覆盖同一资源时的冲突提示](docs/screenshots/skins.png)

### Lua Mod 管理

选择模组后查看模块 ID、依赖和本次运行回执。下图的示例模组缺少 `test.missing`。管理器会保留勾选并给出提示，请补齐依赖再检查运行状态。可从页面底部打开配置或重载所选模组。

![Lua 模组、运行状态和缺少依赖的提示](docs/screenshots/lua.png)

### 开始游戏

核对已启用的皮肤和 Lua 模组数量。启动后可在左下角查看 Lua 回执进度，回执不完整时回到 Lua 管理页定位具体模组。

![联合启动页显示模组数量、依赖提示和回执进度](docs/screenshots/launch.png)

### 创意工坊

**工坊来源**　创意工坊由 [MODULUS（模序）](https://github.com/modulus-dot) 提供，可访问[模序创意工坊原站](https://modulus.top/mods/)或查看[原作者的工具箱项目](https://github.com/modulus-dot/azurpromilia-toolbox)。各个 Mod 由对应作者创作。

按角色筛选，或搜索名称、作者和标签。图中搜索了「竞速」。取得皮肤包后可直接拖进窗口，也可以点击「导入本地 Mod」。

![创意工坊按关键字筛选皮肤](docs/screenshots/workshop.png)

截图中的[源千代·红蓝竞速套装](https://modulus.top/mods/?mod=11077)由 [SprinklerCat](https://gamebanana.com/members/5510284) 和 [LinStar_](https://gamebanana.com/members/3553278) 共同署名。请到 [GameBanana 原始发布页](https://gamebanana.com/mods/760177)查看作者说明和更新。

### DLSS 与帧生成

退出游戏后选择画质方案。页面列出各方案的功能、快捷键和所需组件。不需要画质增强时可选择「不使用画质插件」。

![显卡优化和画质方案选择](docs/screenshots/frame.png)

### 画质组件

根据显卡选择对应的画质包。可检查组件更新，也可以通过「导入组件文件」使用已下载的 `.azpack` 文件。

![画质包选择和本地组件导入](docs/screenshots/components.png)

### 设置

「游戏与路径」用于确认游戏、启动器和 Lua 目录。更换安装位置后先同步游戏路径，再执行外部入口自检。排查启动问题时可打开「诊断与日志」。

![游戏与路径设置和 Lua 加载器自检](docs/screenshots/settings.png)

## 更新与备份

从系统托盘退出管理器，备份下列文件夹，再同时替换新版本的 EXE 和 DLL。不要混用不同版本的文件。

| 目录 | 内容 |
| --- | --- |
| `mods/skin mods/` | 皮肤包，每个包一个文件夹 |
| `mods/lua mods/` | Lua 模组，按模块 ID 分目录 |
| `config/` | 模组配置与皮肤加载设置 |
| `logs/` | 管理器、皮肤与 Lua 日志 |
| `data/` | 运行组件、缓存和启用状态 |

## 从源码构建

选择 **Code → Download ZIP** 并完整解压，或直接克隆仓库。工程包含本地运行依赖，无需 Git LFS。使用 Windows x64、.NET 10 SDK 和 .NET Framework 4.8，在工程根目录执行以下命令。

```powershell
dotnet msbuild AzurModToolbox.csproj -t:PackageToolbox -p:Configuration=Release
Start-Process -FilePath ".\发布版\AzurModToolbox.exe" -ArgumentList "--verify" -Wait -PassThru
```

构建时自动用工程内的 7-Zip 解压 `Runtime` 下的 7 个分卷并校验 Electron 运行文件，编译 Lua 桥接、资源库和启动器。输出在 `发布版` 目录。`--verify` 只验证程序解包，退出码为 0 表示成功。使用 Node.js 24 可继续运行 `node Tests/conflicts.cjs` 和 `node Tests/skin-ui.cjs`。

这是从发布包恢复后继续维护的工程。桌面应用在 `Desktop/resources/app/out/`，部分前端文件为编译产物，部分运行组件仅有二进制文件。启动器和资源库位于 `Packaging/`，Lua 桥接源码为 `LuaBridge.cs`。

第三方组件及模组遵循各自的许可条款。使用前请了解游戏规则和账号风险。
