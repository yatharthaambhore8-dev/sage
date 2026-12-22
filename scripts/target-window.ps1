# A harmless window for testing typing, keys and clicks. It writes what happened to a file.
param([string]$Log)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$f = New-Object Windows.Forms.Form -Property @{ Text = 'Sage Test Target'; Width = 520; Height = 320; StartPosition = 'CenterScreen'; TopMost = $false }
$t = New-Object Windows.Forms.TextBox -Property @{ Left = 20; Top = 20; Width = 460 }
$p = New-Object Windows.Forms.TextBox -Property @{ Left = 20; Top = 60; Width = 460; UseSystemPasswordChar = $true }
$b = New-Object Windows.Forms.Button -Property @{ Left = 20; Top = 110; Width = 460; Height = 120; Text = 'Click me' }
$save = { [IO.File]::WriteAllText($Log, (@{ text = $t.Text; password = $p.Text; clicks = $script:clicks } | ConvertTo-Json)) }
$script:clicks = 0
$t.Add_TextChanged($save); $p.Add_TextChanged($save)
$b.Add_Click({ $script:clicks++; & $save })
# F8 moves to the password box, so the test can check that typing there is refused.
$f.KeyPreview = $true
$f.Add_KeyDown({ if ($_.KeyCode -eq 'F8') { $p.Focus() } })
$f.Controls.AddRange(@($t, $p, $b))
$f.Add_Shown({ $t.Focus(); & $save })
[void]$f.ShowDialog()
