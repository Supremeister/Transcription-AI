// Тестер «какая сборка подойдёт» для Транскрибатора.
// Компилируется встроенным csc (.NET Framework 4.8), без SDK и зависимостей.
// Задача: до скачивания 3 ГБ определить, есть ли подходящая NVIDIA, хватит ли
// места, и предложить GPU- или CPU-сборку. Ничего не устанавливает без нажатия.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Management;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class Program
{
    [DllImport("kernel32.dll")]
    static extern bool AttachConsole(int processId);

    [STAThread]
    static void Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "--diagnose")
        {
            AttachConsole(-1);
            var text = new TesterForm().DiagnoseText();
            Console.WriteLine(text);
            var outPath = args.Length > 1 ? args[1] : Path.Combine(Path.GetTempPath(), "tester-diagnose.txt");
            try { File.WriteAllText(outPath, text, Encoding.UTF8); } catch { }
            return;
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new TesterForm());
    }
}

public class Variant
{
    public string title { get; set; }
    public string url { get; set; }
    public long size { get; set; }
    public string sha256 { get; set; }
}

public class Manifest
{
    public string version { get; set; }
    public Dictionary<string, Variant> variants { get; set; }
}

public class TesterForm : Form
{
    const string ManifestUrl = "https://github.com/Supremeister/Transcription-AI/releases/latest/download/variants.json";
    const string GpuFallback = "https://github.com/Supremeister/Transcription-AI/releases/latest/download/Transcriptor-GPU-Latest.exe";
    const string CpuFallback = "https://github.com/Supremeister/Transcription-AI/releases/latest/download/Transcriptor-CPU-Latest.exe";

    readonly Color Green = Color.FromArgb(12, 59, 38);
    readonly Color Light = Color.FromArgb(234, 243, 238);

    Label header, details, recommendation, statusLabel;
    Button gpuButton, cpuButton;
    ProgressBar progress;
    Manifest manifest;
    bool nvidia;
    string gpuName = "не найдена";
    long freeGb, ramGb;
    int cores;

    public TesterForm()
    {
        Text = "Транскрибатор — подбор версии";
        Width = 620;
        Height = 470;
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        BackColor = Color.White;
        Font = new Font("Segoe UI", 9f);

        header = new Label
        {
            Text = "Какая версия подойдёт вашему компьютеру",
            Font = new Font("Segoe UI", 14f, FontStyle.Bold),
            ForeColor = Green,
            AutoSize = true,
            Location = new Point(24, 20)
        };

        details = new Label
        {
            AutoSize = false,
            Width = 560,
            Height = 70,
            Location = new Point(24, 62),
            ForeColor = Color.FromArgb(55, 65, 81),
            Text = "Проверяем компьютер..."
        };

        recommendation = new Label
        {
            AutoSize = false,
            Width = 560,
            Height = 44,
            Location = new Point(24, 138),
            Font = new Font("Segoe UI", 10.5f, FontStyle.Bold),
            Text = ""
        };

        gpuButton = new Button
        {
            Text = "Скачать версию для NVIDIA (GPU)",
            Width = 270,
            Height = 46,
            Location = new Point(24, 196),
            BackColor = Green,
            ForeColor = Color.White,
            FlatStyle = FlatStyle.Flat,
            Enabled = false
        };
        gpuButton.FlatAppearance.BorderSize = 0;
        gpuButton.Click += (s, e) => Download("gpu", GpuFallback, true);

        cpuButton = new Button
        {
            Text = "Скачать версию для процессора (CPU)",
            Width = 270,
            Height = 46,
            Location = new Point(314, 196),
            BackColor = Color.FromArgb(240, 240, 240),
            ForeColor = Green,
            FlatStyle = FlatStyle.Flat,
            Enabled = false
        };
        cpuButton.FlatAppearance.BorderColor = Color.FromArgb(200, 200, 200);
        cpuButton.Click += (s, e) => Download("cpu", CpuFallback, false);

        progress = new ProgressBar
        {
            Width = 560,
            Height = 10,
            Location = new Point(24, 262),
            Visible = false
        };

        statusLabel = new Label
        {
            AutoSize = false,
            Width = 560,
            Height = 90,
            Location = new Point(24, 280),
            ForeColor = Color.FromArgb(90, 90, 90),
            Text = ""
        };

        Controls.AddRange(new Control[] { header, details, recommendation, gpuButton, cpuButton, progress, statusLabel });

        Shown += async (s, e) => await StartAsync();
    }

    async Task StartAsync()
    {
        try
        {
            Detect();
            ShowDetails();
            await LoadManifestAsync();
            ShowRecommendation();
            gpuButton.Enabled = true;
            cpuButton.Enabled = true;
        }
        catch (Exception ex)
        {
            statusLabel.Text = "Ошибка проверки: " + ex.Message;
        }
    }

    public string DiagnoseText()
    {
        Detect();
        var gpuLine = nvidia ? gpuName : (graphicsName() + " (NVIDIA не найдена)");
        var verdict = nvidia && freeGb >= 12 ? "gpu" : "cpu";
        return "gpu=" + gpuLine + Environment.NewLine +
               "cores=" + cores + Environment.NewLine +
               "ram_gb=" + ramGb + Environment.NewLine +
               "free_gb=" + freeGb + Environment.NewLine +
               "recommended=" + verdict;
    }

    void Detect()
    {
        var names = new List<string>();
        try
        {
            using (var searcher = new ManagementObjectSearcher("SELECT Name FROM Win32_VideoController"))
            {
                foreach (ManagementObject item in searcher.Get())
                {
                    var name = Convert.ToString(item["Name"]);
                    if (!string.IsNullOrWhiteSpace(name)) names.Add(name.Trim());
                }
            }
        }
        catch { }

        foreach (var name in names)
        {
            if (name.ToUpperInvariant().Contains("NVIDIA")) { nvidia = true; gpuName = name; }
        }

        try
        {
            using (var searcher = new ManagementObjectSearcher("SELECT NumberOfLogicalProcessors, TotalPhysicalMemory FROM Win32_ComputerSystem"))
            {
                foreach (ManagementObject item in searcher.Get())
                {
                    cores = Convert.ToInt32(item["NumberOfLogicalProcessors"]);
                    ramGb = Convert.ToInt64(item["TotalPhysicalMemory"]) / (1024L * 1024L * 1024L);
                }
            }
        }
        catch { }

        try
        {
            var drive = Path.GetPathRoot(Environment.SystemDirectory);
            freeGb = new DriveInfo(drive).AvailableFreeSpace / (1024L * 1024L * 1024L);
        }
        catch { freeGb = -1; }
    }

    void ShowDetails()
    {
        var gpuLine = nvidia ? gpuName : (graphicsName() + " — NVIDIA не найдена");
        details.Text = "Видеокарта: " + gpuLine + Environment.NewLine +
                       "Процессор: " + cores + " потоков, " + ramGb + " ГБ ОЗУ" + Environment.NewLine +
                       "Свободно на диске: " + (freeGb >= 0 ? freeGb + " ГБ" : "неизвестно");
    }

    string graphicsName()
    {
        try
        {
            using (var searcher = new ManagementObjectSearcher("SELECT Name FROM Win32_VideoController"))
            {
                foreach (ManagementObject item in searcher.Get())
                {
                    var name = Convert.ToString(item["Name"]);
                    if (!string.IsNullOrWhiteSpace(name)) return name.Trim();
                }
            }
        }
        catch { }
        return "видеокарта";
    }

    async Task LoadManifestAsync()
    {
        try
        {
            using (var client = new WebClient())
            {
                client.Encoding = Encoding.UTF8;
                client.Headers.Add("User-Agent", "TranscriptorTester");
                var json = await client.DownloadStringTaskAsync(new Uri(ManifestUrl + "?t=" + DateTime.UtcNow.Ticks));
                json = json.TrimStart('\uFEFF');
                manifest = new JavaScriptSerializer().Deserialize<Manifest>(json);
            }
        }
        catch
        {
            manifest = null;
        }

        if (manifest != null && manifest.variants != null)
        {
            if (manifest.variants.ContainsKey("gpu")) gpuButton.Text = "Скачать для NVIDIA · " + SizeText(manifest.variants["gpu"].size);
            if (manifest.variants.ContainsKey("cpu")) cpuButton.Text = "Скачать для процессора · " + SizeText(manifest.variants["cpu"].size);
        }
    }

    static string SizeText(long bytes)
    {
        if (bytes <= 0) return "";
        var gb = bytes / 1024.0 / 1024.0 / 1024.0;
        return gb >= 1 ? gb.ToString("0.0") + " ГБ" : Math.Round(bytes / 1024.0 / 1024.0) + " МБ";
    }

    void ShowRecommendation()
    {
        if (nvidia && freeGb >= 12)
        {
            recommendation.ForeColor = Color.FromArgb(22, 101, 52);
            recommendation.Text = "Рекомендуем версию с GPU: распознавание в 5–10 раз быстрее.";
            gpuButton.BackColor = Green;
        }
        else if (nvidia && freeGb >= 0 && freeGb < 12)
        {
            recommendation.ForeColor = Color.FromArgb(146, 64, 14);
            recommendation.Text = "NVIDIA найдена, но мало места (нужно ~12 ГБ). Рекомендуем версию для процессора.";
        }
        else
        {
            recommendation.ForeColor = Color.FromArgb(30, 64, 175);
            recommendation.Text = "NVIDIA не найдена: подойдёт версия для процессора. Работает так же, только медленнее.";
        }
    }

    async void Download(string key, string fallbackUrl, bool preferGpu)
    {
        var url = fallbackUrl;
        var size = 0L;
        var sha = "";
        if (manifest != null && manifest.variants != null && manifest.variants.ContainsKey(key))
        {
            var variant = manifest.variants[key];
            if (!string.IsNullOrWhiteSpace(variant.url)) url = variant.url;
            size = variant.size;
            sha = variant.sha256;
        }

        if (size > 0 && freeGb >= 0 && freeGb * 1024L * 1024L * 1024L < size + 3L * 1024L * 1024L * 1024L)
        {
            MessageBox.Show(this, "Недостаточно свободного места для скачивания и установки.", "Транскрибатор",
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        gpuButton.Enabled = false;
        cpuButton.Enabled = false;
        progress.Visible = true;
        progress.Value = 0;
        statusLabel.ForeColor = Color.FromArgb(90, 90, 90);

        var target = Path.Combine(Path.GetTempPath(), key == "gpu" ? "Transcriptor-GPU-Setup.exe" : "Transcriptor-CPU-Setup.exe");

        try
        {
            using (var client = new WebClient())
            {
                client.Headers.Add("User-Agent", "TranscriptorTester");
                client.DownloadProgressChanged += (s, e) =>
                {
                    progress.Value = Math.Min(100, e.ProgressPercentage);
                    statusLabel.Text = "Скачиваем: " + SizeText(e.BytesReceived) + " из " + SizeText(e.TotalBytesToReceive);
                };
                await client.DownloadFileTaskAsync(new Uri(url), target);
            }

            statusLabel.Text = "Проверяем файл...";
            if (!string.IsNullOrWhiteSpace(sha))
            {
                var actual = Sha256(target);
                if (!string.Equals(actual, sha, StringComparison.OrdinalIgnoreCase))
                {
                    File.Delete(target);
                    throw new Exception("Файл повреждён при скачивании (не совпала контрольная сумма).");
                }
            }

            statusLabel.Text = "Запускаем установщик...";
            Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
            Close();
        }
        catch (Exception ex)
        {
            statusLabel.ForeColor = Color.FromArgb(153, 27, 27);
            statusLabel.Text = "Не удалось скачать: " + ex.Message +
                Environment.NewLine + "Можно скачать вручную: " + url;
            gpuButton.Enabled = true;
            cpuButton.Enabled = true;
        }
        finally
        {
            progress.Visible = false;
        }
    }

    static string Sha256(string path)
    {
        using (var stream = File.OpenRead(path))
        using (var sha = SHA256.Create())
        {
            var hash = sha.ComputeHash(stream);
            var builder = new StringBuilder();
            foreach (var b in hash) builder.Append(b.ToString("x2"));
            return builder.ToString();
        }
    }
}
