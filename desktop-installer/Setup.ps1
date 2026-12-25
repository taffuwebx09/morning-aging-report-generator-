# Invoked by PST-Pulse-Setup.exe in a hidden PowerShell host.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$baseDir = Join-Path $env:LOCALAPPDATA 'MorningAging'
$runtimeDir = Join-Path $baseDir 'runtime'
$processorDir = Join-Path $baseDir 'processor'
$configDir = Join-Path $env:USERPROFILE '.morning-aging-report-processor'
$logDir = Join-Path $baseDir 'logs'
New-Item -ItemType Directory -Force -Path $baseDir,$logDir,$configDir | Out-Null
$log = Join-Path $logDir 'setup.log'
$source = Join-Path $PSScriptRoot '..\local-processor'
$temp = Join-Path $baseDir ('setup-' + [guid]::NewGuid().ToString('N'))
$staged = Join-Path $temp 'processor'
$stagedRuntime = Join-Path $temp 'runtime'
$oldProcessor = Join-Path $temp 'previous-processor'
$oldRuntime = Join-Path $temp 'previous-runtime'
$firstInstall = -not (Test-Path (Join-Path $configDir 'token'))
$success=$false; $installComplete=$false; $swappedProcessor=$false; $swappedRuntime=$false
$form = New-Object Windows.Forms.Form
$form.Text = 'PST Pulse Setup'
$form.StartPosition='CenterScreen'
$form.ClientSize=New-Object Drawing.Size(490,282)
$form.FormBorderStyle='FixedDialog'; $form.MaximizeBox=$false; $form.MinimizeBox=$false
$form.BackColor=[Drawing.Color]::White
$form.Font=New-Object Drawing.Font('Segoe UI',10)
$iconPath=Join-Path $PSScriptRoot 'pst-pulse.ico'
if(Test-Path $iconPath){$form.Icon=New-Object Drawing.Icon($iconPath)}
$title=New-Object Windows.Forms.Label
$title.Text='PST Pulse';$title.Font=New-Object Drawing.Font('Segoe UI',23,[Drawing.FontStyle]::Bold)
$title.ForeColor=[Drawing.Color]::FromArgb(33,22,78);$title.AutoSize=$true;$title.Location=New-Object Drawing.Point(25,22)
$form.Controls.Add($title)
$caption=New-Object Windows.Forms.Label
$caption.Text='Windows Installation';$caption.AutoSize=$true;$caption.ForeColor=[Drawing.Color]::DimGray;$caption.Location=New-Object Drawing.Point(29,67);$form.Controls.Add($caption)
$stage=New-Object Windows.Forms.Label
$stage.Text='Preparing setup...';$stage.Size=New-Object Drawing.Size(435,44);$stage.Location=New-Object Drawing.Point(29,107);$form.Controls.Add($stage)
$bar=New-Object Windows.Forms.ProgressBar
$bar.Location=New-Object Drawing.Point(29,158);$bar.Size=New-Object Drawing.Size(430,17);$form.Controls.Add($bar)
$detail=New-Object Windows.Forms.Label
$detail.Text='Your existing reports and credentials will be preserved.';$detail.Size=New-Object Drawing.Size(435,44);$detail.ForeColor=[Drawing.Color]::DimGray;$detail.Location=New-Object Drawing.Point(29,190);$form.Controls.Add($detail)
$button=New-Object Windows.Forms.Button
$button.Text='Open PST Pulse';$button.Size=New-Object Drawing.Size(135,32);$button.Location=New-Object Drawing.Point(324,237);$button.Enabled=$false;$form.Controls.Add($button)
$form.add_FormClosing({param($sender,$e) if(-not $script:success){$e.Cancel=$true}})
$form.Show(); [Windows.Forms.Application]::DoEvents()
function Stage([int]$value,[string]$text){
 $bar.Value=$value; $stage.Text=$text
 Add-Content -LiteralPath $log -Value ("{0} {1}" -f (Get-Date -Format s),$text)
 [Windows.Forms.Application]::DoEvents()
}
function Run-Hidden([string]$exe,[string]$arguments,[string]$cwd){
 $p=New-Object Diagnostics.ProcessStartInfo
 $p.FileName=$exe;$p.Arguments=$arguments;$p.WorkingDirectory=$cwd;$p.UseShellExecute=$false;$p.CreateNoWindow=$true
 $p.RedirectStandardOutput=$true;$p.RedirectStandardError=$true
 $proc=[Diagnostics.Process]::Start($p)
 $o=$proc.StandardOutput.ReadToEndAsync();$e=$proc.StandardError.ReadToEndAsync()
 while(-not $proc.WaitForExit(150)){[Windows.Forms.Application]::DoEvents()}
 $out=$o.GetAwaiter().GetResult();$err=$e.GetAwaiter().GetResult()
 Add-Content -LiteralPath $log -Value ($out+" "+$err)
 if($proc.ExitCode -ne 0){throw "Dependency installation failed (exit $($proc.ExitCode)). See setup.log."}
}
function Stop-InstalledProcessor {
 $health=$null
 try{$health=Invoke-RestMethod 'http://127.0.0.1:47831/api/health' -TimeoutSec 2}catch{}
 if(-not $health){return}
 $keyFile=Join-Path $configDir 'token'
 if(-not (Test-Path $keyFile)){throw 'Port 47831 is in use. Close the other application before installing.'}
 $headers=@{'X-Processor-Token'=(Get-Content -Raw -LiteralPath $keyFile).Trim()}
 try{$verified=Invoke-RestMethod 'http://127.0.0.1:47831/api/verify' -Headers $headers -TimeoutSec 2}catch{throw 'Another or unverified process uses port 47831. Setup stopped safely.'}
 if(-not $verified.ok){throw 'Unverified processor on port 47831. Setup stopped safely.'}
 if($health.product -eq 'pst-pulse'){
   try{Invoke-RestMethod 'http://127.0.0.1:47831/api/maintenance/shutdown' -Method Post -Headers $headers -TimeoutSec 5|Out-Null}
   catch{throw 'A report, download or email may be in progress. Finish it and run Setup again.'}
 }else{
   # Previous version has no graceful-maintenance API. Obtain explicit confirmation
   # before stopping only the exact installed processor, never any other Node process.
   $choice=[Windows.Forms.MessageBox]::Show('An older local processor is running. Finish all reports, downloads and email sends first. Stop the old processor and update now?','PST Pulse Update',[Windows.Forms.MessageBoxButtons]::YesNo,[Windows.Forms.MessageBoxIcon]::Question)
   if($choice -ne [Windows.Forms.DialogResult]::Yes){throw 'Update cancelled. Nothing was replaced.'}
   $exact=Join-Path $runtimeDir 'node.exe'
   $matches=@(Get-CimInstance Win32_Process|Where-Object{$_.ExecutablePath -eq $exact -and $_.CommandLine -match 'server\.js'})
   if($matches.Count -ne 1){throw 'Could not identify the old installed processor safely. Close it and reopen Setup.'}
   Stop-Process -Id $matches[0].ProcessId -ErrorAction Stop
 }
 for($i=0;$i -lt 30;$i++){
   Start-Sleep -Milliseconds 300
   try{Invoke-RestMethod 'http://127.0.0.1:47831/api/health' -TimeoutSec 1|Out-Null}catch{return}
 }
 throw 'Local processor did not stop in time. Please try again.'
}
try{
 if(-not [Environment]::Is64BitOperatingSystem){throw 'PST Pulse requires 64-bit Windows.'}
 if(-not $env:PST_SETUP_EXE -or -not (Test-Path -LiteralPath $env:PST_SETUP_EXE)){throw 'Open the PST-Pulse-Setup.exe installer from the Tools page.'}
 if(-not (Test-Path (Join-Path $source 'server.js'))){throw 'Installation files are incomplete. Download the setup again.'}
 New-Item -ItemType Directory -Force -Path $temp,$staged | Out-Null
 Stage 10 'Checking portable Node.js runtime...'
 $node=Join-Path $runtimeDir 'node.exe'
 $npm=Join-Path $runtimeDir 'node_modules\npm\bin\npm-cli.js'
 $runtimeValid=(Test-Path $node) -and (Test-Path $npm)
 if($runtimeValid){
  $version=(Get-Item -LiteralPath $node).VersionInfo.FileMajorPart
  if($version -lt 24){$runtimeValid=$false}
 }
 if(-not $runtimeValid){
   Stage 20 'Downloading official Node.js 24 LTS runtime...'
   $releases=Invoke-RestMethod 'https://nodejs.org/dist/index.json'
   $release=$releases|Where-Object{$_.version -match '^v24\.' -and $_.lts -and $_.files -contains 'win-x64-zip'}|Select-Object -First 1
   if(-not $release){throw 'Official Node.js 24 LTS release could not be found.'}
   $archiveName="node-$($release.version)-win-x64.zip"
   $url="https://nodejs.org/dist/$($release.version)"
   $zip=Join-Path $temp $archiveName
   $web=New-Object System.Net.WebClient
   try{
     $task=$web.DownloadFileTaskAsync([uri]"$url/$archiveName",$zip)
     while(-not $task.IsCompleted){[Windows.Forms.Application]::DoEvents();Start-Sleep -Milliseconds 120}
     $task.GetAwaiter().GetResult()
   }finally{$web.Dispose()}
   Stage 35 'Verifying and extracting the runtime...'
   $checksum=(Invoke-WebRequest "$url/SHASUMS256.txt" -UseBasicParsing).Content
   $line=($checksum -split "`n"|Where-Object{$_.Trim() -match ('\s'+[regex]::Escape($archiveName)+'$')}|Select-Object -First 1)
   if(-not $line -or (Get-FileHash $zip -Algorithm SHA256).Hash -ne ($line.Trim() -split '\s+')[0]){throw 'Node.js checksum verification failed.'}
   $extract=Join-Path $temp 'extract'
   Expand-Archive -LiteralPath $zip -DestinationPath $extract
   $folder=Get-ChildItem $extract -Directory|Select-Object -First 1
   Move-Item -LiteralPath $folder.FullName -Destination $stagedRuntime
   $node=Join-Path $stagedRuntime 'node.exe';$npm=Join-Path $stagedRuntime 'node_modules\npm\bin\npm-cli.js'
 }
 Stage 48 'Installing local processor dependencies...'
 $env:PATH=(Split-Path -Parent $node)+';'+$env:PATH
 Copy-Item (Join-Path $source '*') $staged -Recurse -Force
 Run-Hidden $node ('"'+$npm+'" ci --omit=dev --no-audit --no-fund') $staged
 Run-Hidden $node '--check server.js' $staged
 Stage 73 'Preparing private Gmail configuration...'
 $oauthTarget=Join-Path $configDir 'oauth-client.json'
 if(-not (Test-Path $oauthTarget)){
  $picker=New-Object Windows.Forms.OpenFileDialog
  $picker.Title='Select approved Google Desktop OAuth JSON (optional)'
  $picker.Filter='Google OAuth JSON (*.json)|*.json';$picker.CheckFileExists=$true
  if($picker.ShowDialog($form) -eq [Windows.Forms.DialogResult]::OK){
   try{$data=Get-Content -LiteralPath $picker.FileName -Raw|ConvertFrom-Json;$c=$data.installed;if(-not $c){$c=$data.web}
     if(-not $c.client_id -or -not $c.client_secret){throw 'Invalid Google Desktop OAuth JSON.'}
     Copy-Item -LiteralPath $picker.FileName -Destination $oauthTarget
   }catch{[Windows.Forms.MessageBox]::Show('OAuth file was not installed. Reports still work; rerun setup with an approved OAuth JSON to enable Gmail.','PST Pulse')|Out-Null}
  }
 }
 Stage 82 'Switching to the updated local processor...'
 Stop-InstalledProcessor
 if(-not $runtimeValid){
  if(Test-Path $runtimeDir){Move-Item -LiteralPath $runtimeDir -Destination $oldRuntime}
  $swappedRuntime=$true
  Move-Item -LiteralPath $stagedRuntime -Destination $runtimeDir
 }
 if(Test-Path $processorDir){Move-Item -LiteralPath $processorDir -Destination $oldProcessor}
 $swappedProcessor=$true
 Move-Item -LiteralPath $staged -Destination $processorDir
 Stage 91 'Creating PST Pulse desktop and Start menu shortcuts...'
 $installedExe=Join-Path $baseDir 'PST Pulse.exe'
 if($env:PST_SETUP_EXE -ne $installedExe){Copy-Item -LiteralPath $env:PST_SETUP_EXE -Destination $installedExe -Force}
 $installedIcon=Join-Path $baseDir 'pst-pulse.ico'
 Copy-Item -LiteralPath $iconPath -Destination $installedIcon -Force
 $desktop=[Environment]::GetFolderPath('Desktop')
 $programs=[Environment]::GetFolderPath('Programs')
 $shell=New-Object -ComObject WScript.Shell
 function Shortcut([string]$folder,[string]$name,[string]$arguments){
   $link=$shell.CreateShortcut((Join-Path $folder ($name+'.lnk')))
   $link.TargetPath=$installedExe;$link.Arguments=$arguments;$link.WorkingDirectory=$baseDir
   $link.IconLocation=$installedIcon+',0';$link.Description='PST Pulse - Morning PST Report';$link.Save()
 }
 Shortcut $desktop 'PST Pulse' '--launch'
 Shortcut $programs 'PST Pulse' '--launch'
 Shortcut $programs 'PST Pulse - Connection Key' '--key'
 # Replace the known legacy shortcut only after all new shortcuts have been created.
 $legacy=Join-Path $desktop 'Start Morning Aging Processor.lnk'
 if(Test-Path $legacy){Remove-Item -LiteralPath $legacy -Force -ErrorAction SilentlyContinue}
 Stage 100 'Installation complete!'
 $detail.Text='The desktop shortcut is ready. PST Pulse runs silently in the background.'
 $script:installComplete=$true;$script:success=$true;$button.Enabled=$true
 $button.Add_Click({$form.Close()})
 while($form.Visible){[Windows.Forms.Application]::DoEvents();Start-Sleep -Milliseconds 50}
 # Start the installed GUI launcher (not a terminal); show private key prompt on new PCs.
 $args='--launch';if($firstInstall){$args='--launch --key'}
 Start-Process -FilePath $installedExe -ArgumentList $args
}catch{
 Add-Content -LiteralPath $log -Value $_.Exception.Message
 if($swappedProcessor){Remove-Item -LiteralPath $processorDir -Recurse -Force -ErrorAction SilentlyContinue;if(Test-Path $oldProcessor){Move-Item $oldProcessor $processorDir -ErrorAction SilentlyContinue}}
 if($swappedRuntime){Remove-Item -LiteralPath $runtimeDir -Recurse -Force -ErrorAction SilentlyContinue;if(Test-Path $oldRuntime){Move-Item $oldRuntime $runtimeDir -ErrorAction SilentlyContinue}}
 $script:success=$true;$form.Close()
 [Windows.Forms.MessageBox]::Show(("Setup did not complete: "+$_.Exception.Message+"`n`nLog: "+$log),'PST Pulse Setup',[Windows.Forms.MessageBoxButtons]::OK,[Windows.Forms.MessageBoxIcon]::Error)|Out-Null
 exit 1
}finally{
 if((Test-Path $temp) -and ($script:installComplete -or (-not (Test-Path $oldProcessor) -and -not (Test-Path $oldRuntime)))){Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue}
}
