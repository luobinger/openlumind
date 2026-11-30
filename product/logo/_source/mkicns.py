import icnsutil, subprocess, tempfile, os, sys
root = "/workspace/openlumind-brand"
for t in ("light", "dark"):
    d = tempfile.mkdtemp(); img = icnsutil.IcnsFile()
    for key, s in [('icp4',16),('icp5',32),('ic07',128),('ic08',256),('ic09',512),('ic10',1024),('ic11',32),('ic12',64),('ic13',256),('ic14',512)]:
        p = f"{d}/{s}.png"
        if not os.path.exists(p):
            subprocess.run(["rsvg-convert","-w",str(s),"-h",str(s),f"{root}/01_icon/macos/openlumind-icon-{t}-macos.svg","-o",p], check=True)
        img.add_media(key, file=p)
    img.write(f"{root}/01_icon/openlumind-icon-{t}.icns", toc=True)
    print(t, icnsutil.IcnsFile.description(f"{root}/01_icon/openlumind-icon-{t}.icns").count("png"), "png entries")
