# AzurModToolbox · 蓝色星原 Mod 管理器

AzurModToolbox 是一款面向 Windows x64 的非官方《蓝色星原》Mod 管理器。你可以在同一个窗口管理角色皮肤和 Lua 模组，分别勾选想用的内容，再点击一次「开始游戏」一起加载。

本项目以 **MODULUS（模序）** 制作的 **[AzurFrameToolbox（蓝色星原画面工具箱）](https://github.com/modulus-dot/azurpromilia-toolbox)** 为原型，沿用其画质设置、皮肤管理和创意工坊功能，并整合了 horizon8964 的 AzurLuaModLoader。感谢原作者的工作。

## 主要功能

| 页面 | 可以做什么 |
| --- | --- |
| 皮肤 Mod 管理 | 用文字列表查看全部皮肤，或按角色浏览。展开条目查看详情、切换启用状态。检测到可识别的资源冲突时，管理器会停用冲突项并提示。 |
| Lua Mod 管理 | 自动识别本地模组，检查依赖，查看运行状态。双击模组即可在窗口内修改配置。 |
| 创意工坊 | 按角色、名称或作者查找外观 Mod，预览后可将下载的文件导入管理器。 |
| 开始游戏 | 查看两类模组的启用数量，联合启动后查看 Lua 运行回执。 |
| DLSS 与帧生成 | 管理画质组件、超分辨率和帧生成选项。可用功能取决于显卡、驱动和游戏版本。 |

## 获取与运行

仓库使用 [Git LFS](https://git-lfs.com/) 存放 `AzurModToolbox.dll`。安装 Git 和 Git LFS 后，在终端运行以下命令。

```powershell
git lfs install
git clone https://github.com/kiawujue/AzurModToolbox.git
cd AzurModToolbox
git lfs pull
```

将项目放在可写的本地 NTFS 目录中，保持 `AzurModToolbox.exe` 和 `AzurModToolbox.dll` 位于同一目录。运行环境需要 .NET Framework 4.8。

> 如果 DLL 只有几百字节，说明拿到的是 Git LFS 指针。请在克隆的仓库目录运行 `git lfs pull` 获取完整文件。

## 第一次使用

1. 双击 `AzurModToolbox.exe`，在「设置 → 游戏与路径」确认游戏客户端和启动器位置。
2. 将解压后的模组文件夹放入下表对应的目录，也可以使用管理页的导入按钮。发布版不附带个人模组。
3. 在「皮肤 Mod 管理」和「Lua Mod 管理」中勾选需要的模组。Lua 模组如有依赖，请先启用依赖项。
4. 打开「开始游戏」，核对启用数量后启动。游戏初始化需要一些时间，可在 Lua 管理页查看每个模组的运行状态。

| 目录 | 用途 |
| --- | --- |
| `mods/skin mods/` | 放置兼容 3DMigoto 的皮肤模组，保留包内 INI 和资源文件的相对位置。 |
| `mods/lua mods/` | 每个模组单独放一个文件夹，例如 `mods/lua mods/example/mod.ini`。入口脚本按清单声明放置。 |
| `config/` | 保存 Lua 模组配置和皮肤加载设置。 |
| `logs/` | 按 Lua、皮肤及管理器分类存放日志。 |
| `data/` | 存放运行组件、缓存和启用状态。Lua 开关记录在 `data/AzurLua/enabled.ini`。 |

更新前请先从系统托盘退出管理器，备份以上目录，再在仓库中运行 `git pull --ff-only` 和 `git lfs pull`。手动更新时，请同时替换同一版本的 EXE 和 DLL。

## 项目状态与反馈

本项目计划开放源码。当前仓库提供 Windows 发布版，尚未发布源码或指定开源许可证。第三方组件及模组遵循各自的许可条款。

使用第三方模组可能导致游戏异常或账号风险。请遵守游戏及平台规则，仅使用可信来源的文件。

遇到问题时，欢迎在 [Issues](https://github.com/kiawujue/AzurModToolbox/issues) 提交管理器版本、复现步骤和相关日志片段。提交前请隐去账号信息、用户名和本机路径。
