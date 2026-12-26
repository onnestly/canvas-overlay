using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Threading;
using System.Diagnostics;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using Microsoft.Win32;
using Forms=System.Windows.Forms;
using D=System.Collections.Generic.Dictionary<string,object>;
namespace CanvasOverlayNative {
class State { public string File="";public double X=35,Y=120,Opacity=.85;public bool DesktopOnly=true; }
class App:Application {
 static string Home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"CanvasOverlay");
 static string IPC=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"CanvasOverlayNative");
 static string Config=Path.Combine(Home,"state.json"),Request=Path.Combine(IPC,"request.json"),Response=Path.Combine(IPC,"status.json");
 static JavaScriptSerializer Json=new JavaScriptSerializer();
 static SolidColorBrush B(string v){return new SolidColorBrush((Color)ColorConverter.ConvertFromString(v));}
 State state=new State();Window bubble;Border border;DispatcherTimer timer;bool moving,wasDrag,shutting; bool? lastTopmost;Point mouseStart,windowStart;DateTime pendingUntil=DateTime.MinValue, startupUntil=DateTime.MinValue; string startupRequest="";
 [DllImport("user32.dll")]static extern bool SetProcessDpiAwarenessContext(IntPtr value);
 [DllImport("user32.dll")]static extern bool SetWindowPos(IntPtr h,IntPtr insert,int x,int y,int cx,int cy,uint flags);
 [DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr h,out RECT r);
 delegate bool EnumProc(IntPtr h,IntPtr l);
 [DllImport("user32.dll")]static extern bool EnumWindows(EnumProc f,IntPtr l);
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")]static extern bool IsIconic(IntPtr h);[DllImport("user32.dll")]static extern int GetWindowLong(IntPtr h,int index);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,StringBuilder name,int len);
 [DllImport("dwmapi.dll")]static extern int DwmGetWindowAttribute(IntPtr h,int attr,out int value,int size);
 static bool IsCoveringWindow(IntPtr h,IntPtr own,RECT widget){if(h==own||!IsWindowVisible(h)||IsIconic(h))return false;var s=new StringBuilder(128);GetClassName(h,s,s.Capacity);string cls=s.ToString();if(cls=="Progman"||cls=="WorkerW"||cls=="Shell_TrayWnd"||cls=="Shell_SecondaryTrayWnd"||cls=="DV2ControlHost"||cls=="SysShadow"||cls=="tooltips_class32")return false;int cloak;try{if(DwmGetWindowAttribute(h,14,out cloak,4)==0&&cloak!=0)return false;}catch{}RECT r;if(!GetWindowRect(h,out r))return false;if(r.Right-r.Left<20||r.Bottom-r.Top<20)return false;return r.Left<widget.Right&&r.Right>widget.Left&&r.Top<widget.Bottom&&r.Bottom>widget.Top;}
 List<IntPtr> ZOrder(){var result=new List<IntPtr>();EnumWindows((h,l)=>{result.Add(h);return true;},IntPtr.Zero);return result;}
 void LowerBehindApps(){RECT widget;IntPtr own=Handle;if(!GetWindowRect(own,out widget))return;var z=ZOrder();int ownIndex=z.IndexOf(own);IntPtr lowest=IntPtr.Zero;int lowestIndex=-1;
 for(int i=0;i<z.Count;i++){IntPtr h=z[i];if((GetWindowLong(h,-20)&8)!=0)continue;if(IsCoveringWindow(h,own,widget)){lowest=h;lowestIndex=i;}}
 if(lowest!=IntPtr.Zero&&ownIndex>=0&&ownIndex<lowestIndex)SetWindowPos(own,lowest,0,0,0,0,0x0010|0x0001|0x0002);
 }
 void RefreshVisibility(bool overlayOpen){if(overlayOpen){pendingUntil=DateTime.MinValue;if(bubble.IsVisible)bubble.Hide();return;}if(DateTime.UtcNow<pendingUntil){if(bubble.IsVisible)bubble.Hide();return;}
 bool top=!state.DesktopOnly||moving;
 if(lastTopmost!=top){bubble.Topmost=top;lastTopmost=top;if(!top)SetWindowPos(Handle,new IntPtr(-2),0,0,0,0,0x0010|0x0001|0x0002);}
 if(!bubble.IsVisible){bubble.Show();Restore();}
 if(!top)LowerBehindApps();}



 [StructLayout(LayoutKind.Sequential)]struct RECT{public int Left,Top,Right,Bottom;}
 static IntPtr TOPMOST=new IntPtr(-1);
 IntPtr Handle{get{return new WindowInteropHelper(bubble).Handle;}}
 static Point CursorPoint(){var p=Forms.Cursor.Position;return new Point(p.X,p.Y);}
 static void WriteAtomic(string path,string content){Directory.CreateDirectory(Path.GetDirectoryName(path));string temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";File.WriteAllText(temp,content,new UTF8Encoding(false));try{if(File.Exists(path))File.Replace(temp,path,null);else File.Move(temp,path);}finally{if(File.Exists(temp))File.Delete(temp);}}
 void Load(){try{if(File.Exists(Config))state=Json.Deserialize<State>(File.ReadAllText(Config));}catch{}if(state==null)state=new State();}
 void Save(){try{WriteAtomic(Config,Json.Serialize(state));}catch{}}
 D ReadStatus(){try{if(!File.Exists(Response)||DateTime.UtcNow-File.GetLastWriteTimeUtc(Response)>TimeSpan.FromSeconds(4))return null;return Json.Deserialize<D>(File.ReadAllText(Response));}catch{return null;}}
 static string VaultRoot(string file){if(String.IsNullOrEmpty(file))return null;var p=Path.GetDirectoryName(file);while(p!=null&&!Directory.Exists(Path.Combine(p,".obsidian")))p=Path.GetDirectoryName(p);return p;}
 bool IsReady(){var status=ReadStatus();if(status==null||!status.ContainsKey("ready")||!Convert.ToBoolean(status["ready"]))return false;string root=VaultRoot(state.File);return root==null||(status.ContainsKey("root")&&String.Equals(root,Convert.ToString(status["root"]),StringComparison.OrdinalIgnoreCase));}
 static string OpenUri(string file){string root=VaultRoot(file);try{var config=Json.Deserialize<D>(File.ReadAllText(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"obsidian","obsidian.json")));var vaults=config["vaults"] as D;if(vaults!=null)foreach(var entry in vaults){var v=entry.Value as D;if(v!=null&&v.ContainsKey("path")&&String.Equals(root,Convert.ToString(v["path"]),StringComparison.OrdinalIgnoreCase))return "obsidian://open?vault="+Uri.EscapeDataString(entry.Key);}}catch{}return "obsidian://open?path="+Uri.EscapeDataString(file)+"&paneType=tab";}
 static bool ObsidianRunning(){var ps=Process.GetProcessesByName("Obsidian");try{return ps.Length>0;}finally{foreach(var p in ps)p.Dispose();}}
 static long NowMs(){return (long)(DateTime.UtcNow-new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc)).TotalMilliseconds;}
 const string RunKey=@"Software\Microsoft\Windows\CurrentVersion\Run",RunName="CanvasOverlay";
 static bool StartupEnabled(){using(var key=Registry.CurrentUser.OpenSubKey(RunKey)){return key!=null&&String.Equals(Convert.ToString(key.GetValue(RunName)),"\""+Process.GetCurrentProcess().MainModule.FileName+"\"",StringComparison.OrdinalIgnoreCase);}}
 static void SetStartup(bool enabled){using(var key=Registry.CurrentUser.CreateSubKey(RunKey)){if(enabled)key.SetValue(RunName,"\""+Process.GetCurrentProcess().MainModule.FileName+"\"",RegistryValueKind.String);else key.DeleteValue(RunName,false);}}
 void CancelStartup(){if(String.IsNullOrEmpty(startupRequest))return;try{if(File.Exists(Request)){var req=Json.Deserialize<D>(File.ReadAllText(Request));if(req.ContainsKey("id")&&String.Equals(Convert.ToString(req["id"]),startupRequest))File.Delete(Request);}}catch{}startupRequest="";startupUntil=DateTime.MinValue;}
 void OpenSelection(){if(!String.IsNullOrEmpty(startupRequest))return;if(IsReady()&&ObsidianRunning()){Send("toggle");return;}if(VaultRoot(state.File)==null){MessageBox.Show(bubble,"Choose a Canvas inside an Obsidian vault.","Canvas Overlay");return;}try{var req=CreateRequest("open");req["background"]=!ObsidianRunning();req["expires"]=NowMs()+60000;startupRequest=(string)req["id"];startupUntil=DateTime.UtcNow.AddSeconds(60);WriteAtomic(Request,Json.Serialize(req));Process.Start(new ProcessStartInfo(OpenUri(state.File)){UseShellExecute=true,WindowStyle=(bool)req["background"]?ProcessWindowStyle.Minimized:ProcessWindowStyle.Normal});}catch(Exception e){CancelStartup();MessageBox.Show(bubble,e.Message,"Canvas Overlay");}}
 bool IsOpen(){var status=ReadStatus();return status!=null&&status.ContainsKey("open")&&Convert.ToBoolean(status["open"]);}
 D CreateRequest(string action){RECT r;GetWindowRect(Handle,out r);var p=new System.Drawing.Point((r.Left+r.Right)/2,(r.Top+r.Bottom)/2);return new D{{"id",Guid.NewGuid().ToString("N")},{"action",action},{"file",state.File},{"x",p.X},{"y",p.Y},{"expires",NowMs()+15000}};}
 void Send(string action){try{bool opening=action=="open"||(action=="toggle"&&!IsOpen());WriteAtomic(Request,Json.Serialize(CreateRequest(action)));if(opening){pendingUntil=DateTime.UtcNow.AddSeconds(2);bubble.Hide();}}catch(Exception e){MessageBox.Show(e.Message,"Canvas Overlay");}}
 void Toggle(){if(!String.IsNullOrEmpty(startupRequest))return;if(String.IsNullOrEmpty(state.File)||!File.Exists(state.File)){Choose();return;}OpenSelection();}
 void Choose(){var f=new OpenFileDialog{Title="Choose Obsidian Canvas",Filter="Obsidian canvas (*.canvas)|*.canvas",CheckFileExists=true};if(!String.IsNullOrEmpty(state.File)&&File.Exists(state.File))f.InitialDirectory=Path.GetDirectoryName(state.File);if(f.ShowDialog(bubble)==true){CancelStartup();state.File=f.FileName;Save();OpenSelection();}}
 void Quit(){CancelStartup();if(IsOpen())Send("hide");shutting=true;timer.Stop();Save();Shutdown();}
 void OpenObsidian(){try{if(!String.IsNullOrEmpty(state.File)&&File.Exists(state.File)){var p=Path.GetDirectoryName(state.File);while(p!=null&&!Directory.Exists(Path.Combine(p,".obsidian")))p=Path.GetDirectoryName(p);if(p!=null){string rel=state.File.Substring(p.Length+1).Replace('\\','/');Process.Start("obsidian://open?vault="+Uri.EscapeDataString(Path.GetFileName(p))+"&file="+Uri.EscapeDataString(rel));return;}}Process.Start("obsidian://open");}catch{MessageBox.Show(bubble,"Open Obsidian from its shortcut first.","Canvas Overlay");}}
 void MakeBubble(){
 bubble=new Window{Width=56,Height=56,WindowStyle=WindowStyle.None,ResizeMode=ResizeMode.NoResize,AllowsTransparency=true,Background=Brushes.Transparent,ShowInTaskbar=false,Topmost=true,ShowActivated=false,Title="Canvas Overlay widget",Left=state.X,Top=state.Y};
 border=new Border{CornerRadius=new CornerRadius(14),BorderThickness=new Thickness(1.6),BorderBrush=B("#A18BD6"),Background=B("#E528252F"),Cursor=Cursors.Hand};
 var canvas=new Canvas{Width=42,Height=42,HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center};var lineBrush=B("#C8B2FF");Action<double,double,double,double> line=(x,y,u,v)=>{var l=new System.Windows.Shapes.Line{X1=x,Y1=y,X2=u,Y2=v,Stroke=lineBrush,StrokeThickness=1.6};canvas.Children.Add(l);};line(12,21,24,10);line(12,21,29,30);line(24,10,29,30);
 foreach(var p in new[]{new Point(12,21),new Point(24,10),new Point(29,30)}){var node=new Border{Width=9,Height=7,CornerRadius=new CornerRadius(2),BorderThickness=new Thickness(1.4),BorderBrush=lineBrush,Background=B("#372F47")};Canvas.SetLeft(node,p.X-4.5);Canvas.SetTop(node,p.Y-3.5);canvas.Children.Add(node);}border.Child=canvas;bubble.Content=border;
 border.MouseLeftButtonDown+=(s,e)=>{moving=true;wasDrag=false;mouseStart=CursorPoint();RECT r;GetWindowRect(Handle,out r);windowStart=new Point(r.Left,r.Top);border.CaptureMouse();e.Handled=true;};
 border.MouseMove+=(s,e)=>{if(!moving||e.LeftButton!=MouseButtonState.Pressed)return;var d=CursorPoint()-mouseStart;if(d.Length>4&&!wasDrag){wasDrag=true;if(IsOpen())Send("hide");}if(wasDrag)SetWindowPos(Handle,TOPMOST,(int)(windowStart.X+d.X),(int)(windowStart.Y+d.Y),0,0,0x0010|0x0001|0x0004);};
 border.MouseLeftButtonUp+=(s,e)=>{if(!moving)return;moving=false;border.ReleaseMouseCapture();if(wasDrag){RECT r;if(GetWindowRect(Handle,out r)){state.X=r.Left;state.Y=r.Top;}Save();}else Toggle();e.Handled=true;};
 var ctx=new ContextMenu();AddMenu(ctx,"Choose canvas...",Choose);AddMenu(ctx,"Open / close",Toggle);AddMenu(ctx,"Open Obsidian",OpenObsidian);var desktop=new MenuItem{Header="Show only on desktop",IsCheckable=true,IsChecked=state.DesktopOnly};desktop.Click+=(s,e)=>{state.DesktopOnly=desktop.IsChecked;Save();RefreshVisibility(IsOpen());};ctx.Items.Add(desktop);var startup=new MenuItem{Header="Start with Windows",IsCheckable=true};try{startup.IsChecked=StartupEnabled();}catch{}startup.Click+=(s,e)=>{try{SetStartup(startup.IsChecked);}catch(Exception ex){startup.IsChecked=!startup.IsChecked;MessageBox.Show(bubble,ex.Message,"Canvas Overlay");}};ctx.Items.Add(startup);ctx.Opened+=(s,e)=>{try{startup.IsChecked=StartupEnabled();}catch{}};AddMenu(ctx,"Quit",Quit);border.ContextMenu=ctx;
 bubble.PreviewKeyDown+=(s,e)=>{if(e.Key==Key.Escape&&IsOpen()){Send("hide");e.Handled=true;}};
 bubble.Closing+=(s,e)=>{if(!shutting){e.Cancel=true;Quit();}};
 }
 void AddMenu(ContextMenu menu,string label,Action action){var i=new MenuItem{Header=label};i.Click+=(s,e)=>action();menu.Items.Add(i);}
 void Restore(){RECT r;if(!GetWindowRect(Handle,out r))return;int x=(int)state.X,y=(int)state.Y;if(!Forms.Screen.AllScreens.Any(d=>d.Bounds.Contains(new System.Drawing.Point(x,y)))){var a=Forms.Screen.PrimaryScreen.WorkingArea;x=a.Left+35;y=a.Top+120;}SetWindowPos(Handle,bubble.Topmost?TOPMOST:new IntPtr(-2),x,y,r.Right-r.Left,r.Bottom-r.Top,0x0010);}
 void Tick(){bool r=IsReady();bool o=IsOpen();if(!String.IsNullOrEmpty(startupRequest)){if(o&&r){startupRequest="";startupUntil=DateTime.MinValue;}else if(DateTime.UtcNow>=startupUntil){CancelStartup();MessageBox.Show(bubble,"Obsidian did not open Canvas. Check that Canvas Overlay is enabled in the selected vault.","Canvas Overlay");}}border.ToolTip=r?(o?"Native Canvas is open; Esc or X closes it":"Native Obsidian Canvas • click to open • drag to move"):"Click to open Canvas and start Obsidian if needed";if(!String.IsNullOrEmpty(startupRequest))border.ToolTip="Starting Obsidian...";border.BorderBrush=B(r?"#A18BD6":"#79707F");var status=ReadStatus();if(status!=null&&status.ContainsKey("error")&&!String.IsNullOrEmpty(Convert.ToString(status["error"])))border.ToolTip=Convert.ToString(status["error"]);
 string eventPath=Path.Combine(IPC,"selection.json");try{if(File.Exists(eventPath)){var x=Json.Deserialize<D>(File.ReadAllText(eventPath));File.Delete(eventPath);if(String.IsNullOrEmpty(startupRequest)&&x.ContainsKey("file")&&File.Exists((string)x["file"])){state.File=(string)x["file"];Save();if(x.ContainsKey("open")&&Convert.ToBoolean(x["open"]))Send("open");}}}catch{}
 RefreshVisibility(o);
 }
 void Start(string init,bool show){Load();if(!String.IsNullOrEmpty(init)&&File.Exists(init))state.File=Path.GetFullPath(init);ShutdownMode=ShutdownMode.OnExplicitShutdown;MakeBubble();bubble.Show();Restore();Save();timer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(125)};timer.Tick+=(s,e)=>Tick();timer.Start();if(show)Dispatcher.BeginInvoke(new Action(()=>{Toggle();}),DispatcherPriority.ApplicationIdle);Run();}
 [STAThread]static void Main(string[] args){try{try{SetProcessDpiAwarenessContext(new IntPtr(-4));}catch{}Directory.CreateDirectory(IPC);Directory.CreateDirectory(Home);bool first;using(var mutex=new System.Threading.Mutex(true,"Local\\CanvasOverlayNativeSingleInstance",out first)){string file=args.FirstOrDefault(a=>!a.StartsWith("--")&&File.Exists(a));bool show=args.Contains("--show");if(!first){if(file!=null&&show)WriteAtomic(Path.Combine(IPC,"selection.json"),Json.Serialize(new D{{"file",file},{"open",show}}));return;}new App().Start(file,show);}}catch(Exception e){File.WriteAllText(Path.Combine(IPC,"widget-error.txt"),e.ToString());}}
}
}
