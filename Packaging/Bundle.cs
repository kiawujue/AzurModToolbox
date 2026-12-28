using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Threading;

namespace AzurModToolbox;

public static class Bundle
{
	public static string Materialize()
	{
		Assembly assembly = typeof(Bundle).Assembly;
		string text = assembly.ManifestModule.ModuleVersionId.ToString("N");
		string path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AzurModToolbox", "app");
		using Mutex mutex = new Mutex(initiallyOwned: false, "Local\\AzurModToolbox.Bundle." + text);
		try
		{
			mutex.WaitOne();
		}
		catch (AbandonedMutexException)
		{
		}
		try
		{
			using Stream stream = assembly.GetManifestResourceStream("desktop.zip");
			using ZipArchive zipArchive = new ZipArchive(stream, ZipArchiveMode.Read);
			string directory = Path.Combine(path, text);
			int num = 1;
			while (Directory.Exists(directory))
			{
				if (File.Exists(Path.Combine(directory, ".ready")) && zipArchive.Entries.All((ZipArchiveEntry e) =>
				{
					if (e.Name.Length == 0)
					{
						return true;
					}
					FileInfo fileInfo = new FileInfo(Path.Combine(directory, e.FullName));
					return fileInfo.Exists && fileInfo.Length == e.Length;
				}))
				{
					return directory;
				}
				directory = Path.Combine(path, text + "-" + num);
				num++;
			}
			zipArchive.ExtractToDirectory(directory);
			string[] array = {
				"AzurModToolbox.exe", "resources/app/out/main/index.cjs",
				"resources/app/out/main/azurlua-install.cjs", "bridge/LuaBridge.exe",
				"bridge/AzurLuaModManager.exe", "bridge/AzurLua-0.2.19-Setup.exe",
				"bridge/runtime-template/AzurLuaHost.0.2.2.dll"
			};
			foreach (string text2 in array)
			{
				if (!File.Exists(Path.Combine(directory, text2)))
				{
					throw new InvalidDataException("程序包缺少 " + text2);
				}
			}
			File.WriteAllText(Path.Combine(directory, ".ready"), text);
			return directory;
		}
		finally
		{
			mutex.ReleaseMutex();
		}
	}

	public static void Run(string directory, string home)
	{
		ProcessStartInfo processStartInfo = new ProcessStartInfo(Path.Combine(directory, "AzurModToolbox.exe"));
		processStartInfo.UseShellExecute = false;
		processStartInfo.WorkingDirectory = directory;
		processStartInfo.EnvironmentVariables["AZURMOD_HOME"] = home;
		using (Process.Start(processStartInfo))
		{
		}
	}
}
