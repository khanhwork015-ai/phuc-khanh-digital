import { z } from "zod";

export function facebookPage(value:string):string {
  let url:URL;
  try { url=new URL(value); } catch { return ""; }
  if(url.protocol!=="https:" || !/^(?:(?:www|m|mbasic)\.)?(?:facebook|fb)\.com$/i.test(url.hostname) || url.port || url.username || url.password)return "";
  const path=url.pathname.replace(/\/$/,"").toLowerCase();
  const id=path==="/profile.php"?url.searchParams.get("id"):path.match(/^\/people\/[^/]+\/(\d+)$/)?.[1];
  if(id && /^\d{5,24}$/.test(id))return "https://www.facebook.com/"+id;
  if(!/^\/[a-z0-9][a-z0-9._-]{1,99}$/.test(path)||/^\/(?:groups|watch|reels?|share|posts?|events|photo|login|marketplace|stories|pages|people|videos?|search|.*\.php)$/.test(path))return "";
  return "https://www.facebook.com"+path;
}
export const pageSchema=z.string().trim().max(1200).transform(facebookPage).refine(Boolean,"Cần link HTTPS trực tiếp đến Fanpage Facebook.");
export const scanSchema=z.object({url:pageSchema,mode:z.enum(["own","reference"])}).strict();
const line=z.string().trim().min(3).max(1600).refine(v=>!/[<>@\r\n\u2028\u2029]|\p{Cc}|\p{Cf}|https?:|www\.|(?:\d[ .-]?){9}|\d[\d., ]*(?:₫|(?:vnđ|vnd|đồng|đ)(?![\p{L}\p{N}_]))/iu.test(v),"Bỏ liên hệ, giá, mã điều khiển và liên kết khỏi mô tả.");
const evidence=z.string().trim().max(500).regex(/^(?:\d{5,25}_\d{5,25}|https:\/\/(?:(?:www|m)\.)?facebook\.com\/(?:[\w.-]+\/posts\/|reel\/|story\.php\?story_fbid=|permalink\.php\?story_fbid=|[\w.-]+\/videos\/)[\w.=?&%/-]+)$/i);
export const observationsSchema=z.object({
  period:line,posts:z.number().int().min(1).max(30),images:z.number().int().min(0).max(30),
  confidence:z.enum(["Thấp","Trung bình","Cao"]),summary:line,topics:line,voice:line,structure:line,
  cta:line,visuals:line,ideas:line,gaps:line,sources:z.array(evidence).min(1).max(30),
}).strict().refine(d=>new Set(d.sources).size===d.sources.length&&d.sources.length>=Math.min(3,d.posts)&&d.sources.length<=d.posts,"Thiếu dẫn chứng riêng biệt.")
.refine(d=>d.images>0||d.visuals==="Chưa đủ ảnh","Chưa đọc ảnh thì không suy đoán phong cách ảnh.")
.refine(d=>d.posts>=5||d.confidence==="Thấp","Dưới 5 bài chỉ được ghi độ tin cậy thấp.");
export const styleSchema=z.object({source:pageSchema,scope:z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),report:observationsSchema}).strict();
export type FanpageStyle=z.infer<typeof styleSchema>;
export const styleFields={period:"Thời gian khảo sát",posts:"Số bài",images:"Số ảnh đã xem",confidence:"Độ tin cậy",summary:"Tóm tắt",topics:"Trụ cột nội dung",voice:"Giọng văn",structure:"Công thức bài viết",cta:"Cách kết bài",visuals:"Phong cách ảnh",ideas:"Ý tưởng mới",gaps:"Giới hạn và điểm cần xác minh"} as const;
export const styleKeys=Object.keys(styleFields) as Array<keyof typeof styleFields>;
export function styleMarkdown({source,scope,report}:FanpageStyle){
  return ["# Phong cách Fanpage v1", "- Trang nguồn | "+source,"- Phạm vi | "+scope,
    ...styleKeys.map(k=>"- "+styleFields[k]+" | "+report[k]),"## Dẫn chứng",...report.sources.map(s=>"- "+s),""].join("\n");
}
export function parseStyleMarkdown(text:string):FanpageStyle {
  const lines=text.replace(/^\uFEFF/,"").trim().replace(/\r\n/g,"\n").split("\n");
  function take(prefix:string){const s=lines.shift();if(!s?.startsWith(prefix))throw new Error("Sai mẫu hồ sơ v1 ở mục "+prefix);return s.slice(prefix.length);}
  if(take("# Phong cách Fanpage v1"))throw new Error("Sai phiên bản hồ sơ.");
  const source=take("- Trang nguồn | "),scope=take("- Phạm vi | ");
  const fields=Object.fromEntries(styleKeys.map(k=>{const v=take("- "+styleFields[k]+" | ");return [k,k==="posts"||k==="images"?Number(v):v];}));
  if(take("## Dẫn chứng"))throw new Error("Sai mục dẫn chứng.");
  const parsed=styleSchema.safeParse({source,scope,report:{...fields,sources:lines.map(s=>s.startsWith("- ")?s.slice(2):"")}});
  if(!parsed.success)throw new Error("Hồ sơ không hợp lệ. Kiểm tra "+parsed.error.issues[0].path.join(".")+" và các dẫn chứng.");
  return parsed.data;
}
export function styleGuide(style:FanpageStyle){
  const keys=["topics","voice","structure","cta","visuals","ideas"] as const;
  return ["## Phong cách Fanpage đã chọn", "Chỉ học cách diễn đạt và bố cục. Giữ dữ kiện, xưng hô, nhận diện, từ cấm và góp ý đã chốt của Brand. Viết mới hoàn toàn.",
    ...keys.filter(k=>k!=="visuals"||style.report.images>0).map(k=>"- "+styleFields[k]+" | "+style.report[k])].join("\n");
}
