using System;
using System.Runtime.CompilerServices;
using System.Windows.Forms;
using AzurModToolbox;

internal static class Launcher
{
	[STAThread]
	private static int Main(string[] args)
	{
		Application.EnableVisualStyles();
		try
		{
			return Start(args);
		}
		catch (Exception ex)
		{
			if (args.Length == 0)
			{
				MessageBox.Show(ex.Message + "\n请将同一版本的 AzurModToolbox.exe 和 AzurModToolbox.dll 放在一起。", "蓝色星原 Mod 管理器", MessageBoxButtons.OK, MessageBoxIcon.Hand);
			}
			return 1;
		}
	}

	[MethodImpl(MethodImplOptions.NoInlining)]
	private static int Start(string[] args)
	{
		bool flag = Array.IndexOf(args, "--verify") >= 0;
		string directory = Bundle.Materialize();
		if (!flag)
		{
			Bundle.Run(directory, AppDomain.CurrentDomain.BaseDirectory);
		}
		return 0;
	}
}
