//! The release frontend owns metadata, preview UI, undo and conflict checking.
//! This command owns only image alignment and the exact frame rectangles.
use crate::files::{require_inside_workspace, write_workspace_bytes};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{imageops, ImageFormat, ImageReader, Rgba, RgbaImage};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::HashSet, io::Cursor, path::{Component, Path, PathBuf}};

#[derive(Deserialize)]
pub struct Animation {
    name: String,
    frames: u32,
    row: u32,
}

fn resolve(root: &Path, rel: &str, write: bool) -> Result<PathBuf, String> {
    if rel.is_empty() || rel.contains(['"', '\\', '\n', '\r']) || Path::new(rel).components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err("精灵图需要项目内相对路径".into());
    }
    let target = root.join(rel);
    let path = require_inside_workspace(&target.to_string_lossy(), write)?;
    // Several projects can be open. A symlink into another registered project is still outside this one.
    if !path.starts_with(root) || path != target {
        return Err("精灵图路径包含符号链接或超出项目".into());
    }
    Ok(path)
}

fn encode(img: &RgbaImage) -> Result<Vec<u8>, String> {
    let mut out = Cursor::new(Vec::new());
    img.write_to(&mut out, ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(out.into_inner())
}

/// 只从边缘连通的底色开始扣，保留衣服内部的同色装饰。透明网格不再抠一次。
fn strip_background(img: &mut RgbaImage) -> bool {
    let (w,h) = img.dimensions();
    let mut border: Vec<_> = (0..w).flat_map(|x| [(x,0),(x,h-1)])
        .chain((1..h-1).flat_map(|y| [(0,y),(w-1,y)])).collect();
    let mut colors = std::collections::HashMap::new();
    for &(x,y) in &border {
        let p = img[(x,y)];
        if p[3] < 128 { return false; }
        *colors.entry(p.0).or_insert(0usize) += 1;
    }
    let mut colors: Vec<_> = colors.into_iter().collect();
    colors.sort_unstable_by_key(|&(c,n)| (std::cmp::Reverse(n),c));
    let primary = colors[0].0;
    let gray = |p:[u8;4]| p[0].abs_diff(p[1])<12 && p[1].abs_diff(p[2])<12;
    // 棋盘格的第二种底色也须占据足够边缘，避免吃掉偶然触边的轮廓。
    let secondary = colors.get(1).filter(|(c,n)| *n*5>=border.len() && gray(*c) && gray(primary) && c[0]>120 && primary[0]>120)
        .map_or(primary, |&(c,_)| c);
    let distance = |p:Rgba<u8>| [primary,secondary].iter().map(|c| (0..3).map(|i|p[i].abs_diff(c[i])).max().unwrap()).min().unwrap();
    if border.iter().filter(|&&(x,y)| distance(img[(x,y)])<=24).count()*5 < border.len()*4 { return false; }
    while let Some((x,y))=border.pop(){
        let p=&mut img[(x,y)];
        if p[3]==0 || distance(*p)>32 { continue; }
        *p=Rgba([0;4]);
        if x>0 {border.push((x-1,y));}
        if x+1<w {border.push((x+1,y));}
        if y>0 {border.push((x,y-1));}
        if y+1<h {border.push((x,y+1));}
    }
    // 混入底色的边沿像素先去色再恢复 alpha，避免切换到深色场景时出现白边。
    for y in 1..h-1 { for x in 1..w-1 {
        if [(x-1,y),(x+1,y),(x,y-1),(x,y+1)].iter().all(|&xy| img[xy][3]>0) {continue;}
        let p=&mut img[(x,y)];
        let d=distance(*p);
        if p[3]==0 || d>=100 {continue;}
        let alpha = d as f32 / 100.;
        let bg = if p[0].abs_diff(primary[0]) <= p[0].abs_diff(secondary[0]) {primary} else {secondary};
        if d>32 && (bg[0]>220 || bg[1]>220 || bg[2]>220) {
            for c in 0..3 {p[c]=((p[c] as f32-bg[c] as f32*(1.-alpha))/alpha).round() as u8;}
            p[3]=(p[3] as f32*alpha).round() as u8;
        }
    }}
    true
}

/// 等分时按比例计算两侧边界，不能整除的原图也不丢最后一列像素。
fn crop_cell(raw:&RgbaImage, col:u32,row:u32,cols:u32,rows:u32,keyed:&mut bool)->Option<RgbaImage>{
    let (w,h)=raw.dimensions();
    let (x,y)=(col*w/cols,row*h/rows);
    let mut cell=imageops::crop_imm(raw,x,y,(col+1)*w/cols-x,(row+1)*h/rows-y).to_image();
    *keyed |= strip_background(&mut cell);
    let (mut left,mut top,mut right,mut bottom)=(cell.width(),cell.height(),0,0);
    for (x,y,p) in cell.enumerate_pixels(){
        if p[3]>12 { left=left.min(x); top=top.min(y); right=right.max(x+1); bottom=bottom.max(y+1); }
    }
    (left<right).then(||imageops::crop_imm(&cell,left,top,right-left,bottom-top).to_image())
}

/// 保持宽高比；所有动作共享高度上限，横向张开的手臂不能让某帧突然缩小。
fn render(raw: &RgbaImage, cols:u32, rows:u32, fw:u32, fh:u32, anchor:&str, pixel:bool, actions:&[Animation]) -> Result<(RgbaImage,Value),String> {
    if !(2..=8).contains(&cols) || !(1..=6).contains(&rows) || !(16..=512).contains(&fw) || !(16..=512).contains(&fh)
        || raw.width()/cols<2 || raw.height()/rows<2 || !matches!(anchor,"bottom"|"center") || actions.is_empty() || actions.len()>rows as usize {
        return Err("网格、锚点、帧尺寸或动画数量无效".into());
    }
    let mut keyed=false;
    let mut names=HashSet::new();
    let mut occupied=HashSet::new();
    let mut clips=Vec::new();
    let mut height=fh as f32*0.88;
    for a in actions {
        if !(2..=cols).contains(&a.frames) || a.row>=rows || !occupied.insert(a.row) || !names.insert(&a.name) || a.name.is_empty() || a.name.len()>128 || a.name.chars().any(|c| !c.is_alphanumeric() && c!='_' && c!='-') {return Err("动作名、行号或帧数无效或重复".into());}
        let cells:Vec<_>=(0..a.frames).map(|i|crop_cell(raw,i,a.row,cols,rows,&mut keyed)).collect();
        if cells.iter().flatten().count()<2 {return Err(format!("动作 {} 不足两张可见帧，请检查网格",a.name));}
        for c in cells.iter().flatten(){height=height.min(fw as f32*0.94*c.height() as f32/c.width() as f32);}
        clips.push(cells);
    }
    let mut atlas=RgbaImage::new(cols*fw,rows*fh);
    let mut frames=Vec::new();
    let mut animations=Vec::new();
    let mut repaired=0;
    let filter=if pixel {imageops::FilterType::Nearest} else {imageops::FilterType::Triangle};
    let height=(height.floor() as u32).max(1);
    let top=if anchor=="center" {(fh-height)/2} else {(fh as f32*0.94).round() as u32-height};
    for (a,cells) in actions.iter().zip(clips) {
        let y=a.row*fh;
        for col in 0..a.frames {
            let cell=match &cells[col as usize] {
                Some(c)=>c,
                None=>{
                    repaired+=1;
                    cells.iter().enumerate().filter_map(|(i,c)| c.as_ref().map(|c|(i.abs_diff(col as usize),c)))
                        .min_by_key(|(distance,_)| *distance).ok_or("动作没有可见帧")?.1
                }
            };
            let width=((cell.width() as f32 * height as f32/cell.height() as f32).round() as u32).clamp(1,fw);
            let tile=imageops::resize(cell,width,height,filter);
            let x=col*fw;
            imageops::replace(&mut atlas,&tile,(x+(fw-width)/2).into(),(y+top).into());
            frames.push(json!({"key":format!("{}_{col}",a.name),"x":x,"y":y,"w":fw,"h":fh}));
        }
        let start=a.row*cols;
        let first=imageops::crop_imm(&atlas,0,y,fw,fh).to_image();
        let preview=encode(&imageops::thumbnail(&first,64,64))?;
        // 旧预览字段名保留，实际 MIME 由 data URL 标明，避免额外引入 WebP 编码器。
        animations.push(json!({"name":a.name,"row":a.row,"frames":a.frames,"start_frame":start,"end_frame":start+a.frames-1,
            "preview_webp_data_url":format!("data:image/png;base64,{}",STANDARD.encode(preview))}));
    }
    Ok((atlas,json!({"cols":cols,"rows":rows,"atlas_width":cols*fw,"atlas_height":rows*fh,"frame_width":fw,"frame_height":fh,
        "anchor":anchor,"frames":frames,"animations":animations,"keyed_background":keyed,"repaired_empty_frames":repaired})))
}

/// 两条入口共享同一个网格处理器。参考图重切永不清理原图，生成临时图只处理约定的同目录文件名。
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn align_sprite_sheet(root:String, raw_rel:String, dest_rel:String, grid_cols:u32,grid_rows:u32,frame_width:u32,frame_height:u32,anchor:String,pixel_art:bool,animations:Vec<Animation>,delete_raw:bool)->Result<Value,String>{
    let base=Path::new(&root).canonicalize().map_err(|e|e.to_string())?;
    let src=resolve(&base,&raw_rel,false)?;
    let dest=resolve(&base,&dest_rel,true)?;
    if !dest_rel.to_ascii_lowercase().ends_with(".png") || src==dest || dest.canonicalize().ok().as_ref()==Some(&src) {
        return Err("目标应为另一个 PNG 文件".into());
    }
    if !src.is_file() || src.metadata().map_err(|e|e.to_string())?.len()>64*1024*1024 {return Err("请提供 64 MiB 以内的原图".into());}
    let mut reader=ImageReader::open(&src).and_then(|r|r.with_guessed_format()).map_err(|e|e.to_string())?;
    let mut limits=image::Limits::default();
    limits.max_image_width=Some(8192);
    limits.max_image_height=Some(8192);
    limits.max_alloc=Some(128*1024*1024);
    reader.limits(limits);
    let raw=reader.decode().map_err(|e|e.to_string())?.into_rgba8();
    let (atlas,mut result)=render(&raw,grid_cols,grid_rows,frame_width,frame_height,&anchor,pixel_art,&animations)?;
    let png=encode(&atlas)?;
    write_workspace_bytes(&dest.to_string_lossy(),&png)?;
    result["png_bytes"]=json!(png.len());
    let stem=dest.file_stem().and_then(|s|s.to_str()).ok_or("无效 PNG 路径")?;
    result["raw_deleted"]=json!(delete_raw && src==dest.with_file_name(format!("_{stem}_raw.png")) && resolve(&base,&raw_rel,true).as_ref()==Ok(&src) && std::fs::remove_file(src).is_ok());
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 用两行不同长度、故意错位的图检查穿行、脚底漂移、棋盘底和错误补帧。
    #[test]
    fn sprite_sheet_alignment() {
        let raw=RgbaImage::from_fn(60,40,|x,y| {
            let bg=if y<20 {255} else {if ((x/5+y/5)%2)==0 {220} else {250}};
            if x<40 && (7..13).contains(&(x%20)) && (4..(11+x/20*4)).contains(&(y%20)) {Rgba([200,0,0,255])} else {Rgba([bg,bg,bg,255])}
        });
        let clips=[Animation{name:"jump".into(),row:0,frames:3},Animation{name:"walk".into(),row:1,frames:2}];
        let (atlas,result)=render(&raw,3,2,32,32,"bottom",true,&clips).unwrap();
        assert_eq!(result["repaired_empty_frames"],1);
        assert_eq!(result["frames"][4]["key"],"walk_1");
        assert_eq!(result["animations"][1]["start_frame"],3);
        assert_eq!(result["animations"][1]["end_frame"],4);
        assert_eq!(atlas.dimensions(),(96,64));
        for (x,y) in [(16,0),(48,0),(80,0),(16,32),(48,32)] {
            assert_eq!(atlas[(x,y+29)],Rgba([200,0,0,255]));
            assert_eq!(atlas[(x,y+30)][3],0);
            assert_eq!(atlas[(x,y)][3],0);
        }
        assert_eq!(atlas[(80,60)][3],0);
        assert!(render(&raw,0,2,32,32,"bottom",true,&clips).is_err());
        assert!(render(&RgbaImage::new(60,40),3,2,32,32,"bottom",true,&clips).is_err());
    }

    /// 真实命令回执交给发布前端的帧表编译器。仅在独立验收显式提供的空草稿目录中生成样本。
    #[tokio::test]
    #[ignore = "manual export: OL_SPRITE_FIXTURE_DIR must point to an empty scratch directory"]
    async fn sprite_sheet_export() {
        use std::io::{BufRead, BufReader, Read, Write};
        let root=std::env::var("OL_SPRITE_FIXTURE_DIR").unwrap();
        let dir=Path::new(&root);
        assert!(dir.read_dir().unwrap().next().is_none());
        crate::files::register_workspace_root(root.clone()).unwrap();
        let raw=RgbaImage::from_fn(48,48,|x,y| {
            if (3..(10+x/24*5)).contains(&(x%24)) && (6..19).contains(&(y%24)) {
                Rgba([176, y as u8 * 5, 0, 255])
            } else {Rgba([0;4])}
        });
        // 只模拟供应商的 HTTP 边界，图片解析、落盘和再次加载必须走正式命令。
        let png = encode(&raw).unwrap();
        let response = json!({"data":[{"b64_json":STANDARD.encode(&png)}]}).to_string();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (socket, _) = listener.accept().unwrap();
            socket.set_read_timeout(Some(std::time::Duration::from_secs(5))).unwrap();
            let mut reader = BufReader::new(socket);
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            assert!(line.starts_with("POST /v1/images/generations "));
            let mut size = None;
            loop {
                line.clear();
                assert!(reader.read_line(&mut line).unwrap() > 0);
                if line.trim().is_empty() { break; }
                if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                    size = Some(n.trim().parse::<usize>().unwrap());
                }
            }
            let mut body = vec![0; size.unwrap()];
            reader.read_exact(&mut body).unwrap();
            let request: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(request["prompt"], "two rows of animation");
            assert_eq!(request["model"], "fixture-image");
            write!(reader.get_mut(), "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}", response.len(), response).unwrap();
        });
        let saved = crate::net::generate_image_chat(
            root.clone(), base, String::new(), "fixture-image".into(),
            "two rows of animation".into(), "source.png".into(), None, None, None,
        ).await.unwrap();
        server.join().unwrap();
        assert_eq!(saved["path"], "source.png");
        assert_eq!(saved["bytes"], png.len());
        let source = saved["path"].as_str().unwrap();
        assert_eq!(image::open(dir.join(source)).unwrap().to_rgba8(), raw);
        let call=|out:&str| align_sprite_sheet(root.clone(),source.into(),out.into(),2,2,64,80,"center".into(),false,
            vec![Animation{name:"walk".into(),frames:2,row:0},Animation{name:"hit".into(),frames:2,row:1}],false);
        assert!(call("../out.png").is_err());
        assert!(call("source.png").is_err());
        let reply=call("hero.png").unwrap();
        let hero = image::open(dir.join("hero.png")).unwrap().to_rgba8();
        assert_eq!(hero.dimensions(), (128,160));
        assert_eq!(hero[(32,40)][3], 255);
        assert_eq!(hero[(96,120)][3], 255);
        assert_eq!(hero[(0,0)][3], 0);
        assert_eq!(reply["frames"].as_array().unwrap().len(), 4);
        assert_eq!(image::open(dir.join("source.png")).unwrap().to_rgba8(),raw);
        std::fs::write(dir.join("receipt.json"),reply.to_string()).unwrap();
    }
}
