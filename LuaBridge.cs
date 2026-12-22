using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using AzLua;

internal static class LuaBridge
{
	private sealed class Request
	{
		public string action { get; set; }

		public string root { get; set; }

		public string id { get; set; }

		public string file { get; set; }

		public bool enabled { get; set; }

		public bool portable { get; set; }

		public string game { get; set; }

		public string launcher { get; set; }

		public Dictionary<string, string> values { get; set; }

		public string version { get; set; }

		public string command { get; set; }
	}

	private sealed class LocalFile
	{
		public string file;

		public string name;

		public string kind;
	}

	[STAThread]
	private static void Main()
	{
		Console.InputEncoding = (Console.OutputEncoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
		JavaScriptSerializer javaScriptSerializer = new JavaScriptSerializer();
		string input;
		while ((input = Console.ReadLine()) != null)
		{
			try
			{
				object value = Execute(javaScriptSerializer.Deserialize<Request>(input));
				Console.WriteLine(javaScriptSerializer.Serialize(new
				{
					ok = true,
					value = value
				}));
			}
			catch (Exception ex)
			{
				Console.WriteLine(javaScriptSerializer.Serialize(new
				{
					ok = false,
					error = ex.GetBaseException().Message
				}));
			}
		}
	}

	private static object Execute(Request request)
	{
		string fullPath = Path.GetFullPath(request.root);
		if (!File.Exists(Path.Combine(fullPath, "settings.json")) || !File.Exists(Path.Combine(fullPath, "runtime", "bootstrap.lua")))
		{
			throw new IOException("请选择包含 settings.json 和 runtime 的独立 AzurLuaModLoader 目录。");
		}
		Store store = new Store(fullPath);
		List<string> list = new List<string>();
		if (request.action == "live")
		{
			return store.LiveStatus();
		}
		List<Mod> mods = store.Scan(list);
		if (request.action == "prepareLaunch" || (request.portable && (request.action == "scan" || request.action == "sync")))
		{
			SyncSwitches(store, mods);
		}
		Func<Mod> func = () => mods.SingleOrDefault((Mod m) => m.Id == request.id) ?? throw new InvalidOperationException("找不到选中的模组，请刷新列表。");
		switch (request.action)
		{
		case "launchInfo":
		case "prepareLaunch":
			if (list.Count > 0)
			{
				throw new InvalidOperationException(string.Join(" · ", list));
			}
			var selection = SelectedMods(mods, out var dependencyWarning);
			return new
			{
				active = selection.Select(m => m.Id).ToArray(),
				dependencyWarning,
				live = store.LiveStatus()
			};
		case "sync":
			return new
			{
				count = mods.Count,
				messages = list
			};
		case "scan":
		{
			string warning = "";
			try
			{
				store.Check();
			}
			catch (Exception ex2)
			{
				warning = ex2.Message;
			}
			SelectedMods(mods, out var dependencyNotice);
			if (dependencyNotice.Length > 0) list.Add(dependencyNotice);
			List<LocalFile> incoming = FindLocalFiles(store, list);
			return new
			{
				root = fullPath,
				mods = mods,
				messages = list,
				warning = warning,
				incoming = incoming,
				live = store.LiveStatus(),
				game = store.Config.Game,
				launcher = store.Config.Launcher
			};
		}
		case "check":
			return store.Check();
		case "idle":
		{
			string[] array = new string[2]
			{
				store.Config.Game,
				store.Config.Launcher
			};
			foreach (string text3 in array)
			{
				if (!string.IsNullOrWhiteSpace(text3))
				{
					Process[] processesByName = Process.GetProcessesByName(Path.GetFileNameWithoutExtension(text3));
					Process[] array2 = processesByName;
					for (int num2 = 0; num2 < array2.Length; num2++)
					{
						array2[num2].Dispose();
					}
					if (processesByName.Length != 0)
					{
						throw new InvalidOperationException("请退出游戏和启动器后再关联。");
					}
				}
			}
			return store.Config.Game;
		}
		case "paths":
		{
			string text4 = CheckExe(request.game);
			if (!File.Exists(Path.Combine(Path.GetDirectoryName(text4), "GameAssembly.dll")))
			{
				throw new IOException("游戏 EXE 同目录缺少 GameAssembly.dll。");
			}
			store.Config.Game = text4;
			store.Config.Launcher = (string.IsNullOrWhiteSpace(request.launcher) ? "" : CheckExe(request.launcher));
			store.Save();
			return "已保存游戏和启动器路径。";
		}
		case "import":
		{
			if (!string.Equals(Path.GetExtension(request.file), ".zip", StringComparison.OrdinalIgnoreCase))
			{
				throw new IOException("请选择独立的 Lua ZIP 包。");
			}
			Mod mod2 = store.Import(request.file);
			return "已导入 " + mod2.Name + "，默认停用。";
		}
		case "toggle":
		{
			Mod mod3 = func();
			SaveChoice(store, mod3, request.enabled);
			return mod3.Name + (request.enabled ? " 已请求启用。" : " 已请求停用。");
		}
		case "organize":
		{
			LocalFile localFile = FindLocalFiles(store, list).SingleOrDefault((LocalFile item) => item.kind == "nested" && item.file == request.file);
			if (localFile == null)
			{
				throw new IOException("模组已变化，请刷新。");
			}
			string text = Store.Local(store.ModsPath, localFile.file);
			Mod nested = Store.ReadMod(text);
			if (mods.Any((Mod m) => m.Id == nested.Id))
			{
				throw new IOException("已有同 ID 模组，未移动。");
			}
			string text2 = Store.Local(store.ModsPath, nested.Id);
			if (Directory.Exists(text2))
			{
				throw new IOException("目标文件夹已存在，未移动。");
			}
			Directory.Move(text, text2);
			return "已整理 " + nested.Name + "。";
		}
		case "reload":
			return Reload(store, func(), mods);
		case "catalog":
		case "refreshCatalog":
			try
			{
				return new ModCatalog(fullPath).Get(request.action == "refreshCatalog");
			}
			catch (Exception ex) when (ex is FileNotFoundException || ex is DirectoryNotFoundException)
			{
				throw new IOException("在线目录暂时无法访问。可直接将已解压的模组文件夹放入 Lua 目录，或导入 ZIP。");
			}
		case "download":
		{
			Mod mod = new ModCatalog(fullPath).Install(request.id);
			return "已下载 " + mod.Name + "，默认停用。";
		}
		case "update":
		{
			ModUpdateResult modUpdateResult = new ModCatalog(fullPath).Update(request.id);
			return "已更新至 " + modUpdateResult.version + "，旧版已备份，保留原配置和启用状态。";
		}
		case "readme":
			Process.Start(new ProcessStartInfo(new ModCatalog(fullPath).Get(refresh: false).mods.Single((CatalogEntry m) => m.id == request.id).Readme)
			{
				UseShellExecute = true
			});
			return null;
		case "readOptions":
		case "saveOptions":
			return Options(store, func(), request);
		default:
			throw new ArgumentException("未知的 Lua 管理操作。");
		}
	}

	private static object Options(Store store, Mod mod, Request request)
	{
		string text = Store.Local(mod.Directory, "config.ui.json");
		string path = Store.Local(Path.Combine(store.Root, "config"), mod.Id + ".ini");
		string text2 = "";
		ModUiSchema modUiSchema = null;
		if (File.Exists(text))
		{
			if (new FileInfo(text).Length > 65536)
			{
				throw new IOException("配置说明超过 64 KB。");
			}
			JavaScriptSerializer javaScriptSerializer = new JavaScriptSerializer
			{
				MaxJsonLength = 65536,
				RecursionLimit = 20
			};
			text2 = File.ReadAllText(text);
			modUiSchema = javaScriptSerializer.Deserialize<ModUiSchema>(text2);
			if (modUiSchema != null && modUiSchema.fields != null)
			{
				ModUiField[] fields = modUiSchema.fields;
				foreach (ModUiField modUiField in fields)
				{
					if (modUiField != null && modUiField.type == "boolean")
					{
						modUiField.type = "checkbox";
					}
				}
			}
			ModUi.Validate(modUiSchema);
		}
		string s = string.Join("\0", mod.Directory, mod.Version, text2, File.Exists(path) ? File.ReadAllText(path) : "");
		string text3;
		using (SHA256 sHA = SHA256.Create())
		{
			text3 = Convert.ToBase64String(sHA.ComputeHash(Encoding.UTF8.GetBytes(s)));
		}
		if (request.action == "saveOptions")
		{
			if (request.version != text3)
			{
				throw new InvalidOperationException("模组或配置已被修改，请重新打开配置后再保存。");
			}
			Dictionary<string, string> values = request.values;
			if (values == null || values.Count > 1024 || values.Any((KeyValuePair<string, string> p) => !Regex.IsMatch(p.Key, "^[a-z0-9][a-z0-9._-]{0,95}\\z") || p.Value == null || p.Value.Length > 4096 || p.Value.IndexOfAny(new char[3] { '\r', '\n', '\0' }) >= 0))
			{
				throw new InvalidOperationException("配置键或值无效，请检查长度、换行和特殊字符。");
			}
			if (modUiSchema != null)
			{
				ModUi.Save(store, mod, modUiSchema, values, request.command);
			}
			else
			{
				if (request.command != null)
				{
					throw new InvalidOperationException("此模组没有配置操作。");
				}
				store.SaveOptions(mod, values);
			}
			return "已保存「" + mod.Name + "」的配置。";
		}
		bool repaired = false;
		Dictionary<string, string> dictionary = new Dictionary<string, string>();
		if (modUiSchema != null)
		{
			ModUiField[] fields = modUiSchema.fields;
			for (int i = 0; i < fields.Length; i++)
			{
				foreach (KeyValuePair<string, string> item in ModUi.Defaults(fields[i]))
				{
					dictionary.Add(item.Key, item.Value);
				}
			}
		}
		Dictionary<string, string> values2 = ((modUiSchema == null) ? store.ReadOptions(mod) : ModUi.Read(store, mod, modUiSchema, out repaired));
		return new
		{
			version = text3,
			schema = modUiSchema,
			values = values2,
			defaults = dictionary,
			repaired = repaired
		};
	}

	// The launcher and UI need the selected IDs even when some dependencies
	// aren't ready. Let the runtime report which scripts can actually run.
	private static List<Mod> SelectedMods(List<Mod> mods, out string warning)
	{
		warning = "";
		try { return Store.Order(mods); }
		catch (Exception ex) when (ex.Message.StartsWith("缺少或未启用依赖：", StringComparison.Ordinal)
			|| ex.Message.StartsWith("循环依赖：", StringComparison.Ordinal))
		{
			var selected = mods.Where(m => m.Enabled).ToList();
			var enabled = new HashSet<string>(selected.Select(m => m.Id));
			var missing = selected.SelectMany(m => m.Depends.Where(id => !enabled.Contains(id))
				.Select(id => "「" + m.Name + "」需要 " + id)).Distinct().ToArray();
			warning = (missing.Length == 0 ? ex.Message : string.Join("，", missing))
				+ "。已保留勾选，依赖未就绪的 Lua 模组可能无法运行。";
			return selected;
		}
	}

	// Store.SetEnabled rejects all changes while any dependency is missing.
	// Persist the one requested switch using the same locked settings/INI writer.
	private static void SaveChoice(Store store, Mod mod, bool enabled)
	{
		store.Config.Enabled[mod.Id] = enabled;
		store.Save();
	}

	private static void SyncSwitches(Store store, List<Mod> mods)
	{
		string path = Path.Combine(store.Root, "enabled.ini");
		Dictionary<string, bool> saved = new Dictionary<string, bool>();
		bool flag = false;
		if (File.Exists(path))
		{
			foreach (string item in File.ReadLines(path))
			{
				string text = item.Trim();
				if (text.StartsWith("["))
				{
					flag = text.Equals("[mods]", StringComparison.OrdinalIgnoreCase);
				}
				else
				{
					if (!flag || text.StartsWith(";") || text.StartsWith("#"))
					{
						continue;
					}
					int num = text.IndexOf('=');
					if (num > 0)
					{
						string text2 = text.Substring(0, num).Trim();
						string text3 = text.Substring(num + 1).Trim();
						if ((text3 == "0" || text3 == "1") && Regex.IsMatch(text2, "^[a-z0-9][a-z0-9._-]{0,95}$"))
						{
							saved[text2] = text3 == "1";
						}
					}
				}
			}
		}
		bool flag2 = !File.Exists(path);
		foreach (KeyValuePair<string, bool> item2 in saved)
		{
			if (!store.Config.Enabled.ContainsKey(item2.Key))
			{
				store.Config.Enabled[item2.Key] = item2.Value;
				flag2 = true;
			}
		}
		foreach (Mod mod in mods)
		{
			if (store.Config.Enabled.TryGetValue(mod.Id, out var value))
			{
				mod.Enabled = value;
				continue;
			}
			store.Config.Enabled[mod.Id] = mod.Enabled;
			flag2 = true;
		}
		if (flag2 || store.Config.Enabled.Any((KeyValuePair<string, bool> p) => !saved.ContainsKey(p.Key) || saved[p.Key] != p.Value))
		{
			store.Save();
		}
	}

	private static List<LocalFile> FindLocalFiles(Store store, List<string> messages)
	{
		List<LocalFile> list = new List<LocalFile>();
		Stack<string> stack = new Stack<string>();
		stack.Push("");
		while (stack.Count != 0)
		{
			string text = stack.Pop();
			try
			{
				string text2 = ((text == "") ? store.ModsPath : Store.Local(store.ModsPath, text));
				if (text != "" && File.Exists(Path.Combine(text2, "mod.ini")))
				{
					if (text.Contains("\\"))
					{
						Mod mod = Store.ReadMod(text2);
						list.Add(new LocalFile
						{
							file = text,
							name = mod.Name,
							kind = "nested"
						});
					}
					continue;
				}
				foreach (FileSystemInfo item in new DirectoryInfo(text2).EnumerateFileSystemInfos())
				{
					if ((item.Attributes & FileAttributes.ReparsePoint) != 0)
					{
						continue;
					}
					string text3 = Path.Combine(text, item.Name);
					if (item is DirectoryInfo)
					{
						if (text3.Count((char c) => c == '\\') < 12)
						{
							stack.Push(text3);
						}
					}
					else if (item.Extension.Equals(".zip", StringComparison.OrdinalIgnoreCase))
					{
						list.Add(new LocalFile
						{
							file = item.FullName,
							name = text3,
							kind = "zip"
						});
					}
					else if (item.Extension.Equals(".lua", StringComparison.OrdinalIgnoreCase))
					{
						list.Add(new LocalFile
						{
							file = text3,
							name = text3,
							kind = "script"
						});
					}
				}
			}
			catch (Exception ex)
			{
				messages.Add(text + "  " + ex.Message);
			}
		}
		return list;
	}

	private static string CheckExe(string file)
	{
		if (!File.Exists(file) || !string.Equals(Path.GetExtension(file), ".exe", StringComparison.OrdinalIgnoreCase))
		{
			throw new IOException("请选择有效的 EXE 文件。");
		}
		return Path.GetFullPath(file);
	}

	private static string Reload(Store store, Mod mod, List<Mod> mods)
	{
		if (!mod.Enabled)
		{
			throw new InvalidOperationException("请先启用模组。");
		}
		// Validate only the selected mod's dependency tree. Another mod with
		// missing dependencies must not prevent this one from reloading.
		var relevant = new Dictionary<string, Mod>();
		var available = mods.Where(m => m.Enabled).ToDictionary(m => m.Id);
		var pending = new Stack<string>();
		pending.Push(mod.Id);
		while (pending.Count > 0)
		{
			var id = pending.Pop();
			if (relevant.ContainsKey(id) || !available.TryGetValue(id, out var item)) continue;
			relevant.Add(id, item);
			foreach (var dependency in item.Depends) pending.Push(dependency);
		}
		SelectedMods(relevant.Values.ToList(), out var warning);
		if (warning.Length > 0) return "未执行重载。" + warning;
		Mod mod2 = mods.FirstOrDefault((Mod other) => other.Enabled && other.Depends.Contains(mod.Id));
		if (mod2 != null)
		{
			throw new InvalidOperationException("请先停用依赖此模块的 " + mod2.Name + "。");
		}
		RuntimeStatus runtimeStatus = store.LiveStatus();
		if (runtimeStatus == null)
		{
			return "运行时未连接，脚本将在下次启动时读取。";
		}
		SaveChoice(store, mod, false);
		Stopwatch stopwatch = Stopwatch.StartNew();
		while (stopwatch.Elapsed < TimeSpan.FromSeconds(10.0))
		{
			Thread.Sleep(200);
			RuntimeStatus runtimeStatus2 = store.LiveStatus();
			if (runtimeStatus2 == null || runtimeStatus2.pid != runtimeStatus.pid)
			{
				break;
			}
			ModStatus modStatus = runtimeStatus2.mods?.FirstOrDefault((ModStatus item) => item.id == mod.Id);
			if (modStatus == null)
			{
				continue;
			}
			if (modStatus.state == "stop_failed")
			{
				throw new InvalidOperationException("停止失败，未重新加载。" + modStatus.message);
			}
			if (!(modStatus.state != "disabled"))
			{
				Store store2 = new Store(store.Root);
				List<Mod> list = store2.Scan(new List<string>());
				SaveChoice(store2, list.Single((Mod item) => item.Id == mod.Id), true);
				return "已收到停止回执，正在重新加载 " + mod.Name + "。";
			}
		}
		throw new TimeoutException("未收到本次游戏会话的停止回执。模组保持停用，请检查运行日志。");
	}
}
