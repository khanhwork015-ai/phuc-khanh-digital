import { styleSchema } from "./fanpage-style.ts";
import { z } from "zod";

export function countWords(text: string): number { return text.match(/\S+/gu)?.length ?? 0; }
export function studioValidationMessage(issues:ReadonlyArray<{message:string;path:ReadonlyArray<PropertyKey>}>):string{
  const issue=issues[0];if(!issue)return "Dữ liệu không hợp lệ.";
  if(!/^(Invalid|Too |Unrecognized|Expected)/.test(issue.message))return issue.message;
  const labels:Record<string,string>={title:"Tiêu đề",caption:"Caption",count:"Số bài (1-30)",prompt:"Prompt (3-20.000 ký tự)",mediaIds:"Ảnh đăng",referenceIds:"Tài liệu tham chiếu",posts:"Danh sách bài",internalNotes:"Ghi chú nội bộ",revision:"Phiên bản hồ sơ",primaryColor:"Màu Primary",secondaryColor:"Màu Secondary",accentColor:"Màu nhấn",assets:"Tài sản thương hiệu",brandType:"Loại hồ sơ",postingPlan:"Kế hoạch nội bộ"};
  return (issue.path.map(String).reverse().map((key)=>labels[key]).find(Boolean)||"Thông tin biểu mẫu")+" còn thiếu hoặc chưa đúng định dạng. Vui lòng kiểm tra lại.";
}
const text = (max = 4000) => z.string().max(max).default("");
const multiUrl = z.string().max(4000).refine((value) => !value.trim() || value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).every((line) => /^https?:\/\//i.test(line) && URL.canParse(line)), "Chỉ nhận URL http hoặc https (mỗi link một dòng).").default("");
const color = z.string().regex(/^(|#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6})$/, "Màu cần mã HEX #RGB hoặc #RRGGBB.").default("");
const date = z.string().refine((value) => !value || /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value, "Ngày không hợp lệ.").default("");
export const mediaRoles = ["avatar", "logo_light", "logo_dark", "logo_transparent", "reference", "final", "document"] as const;
export const brandTypeLabels = {customer:"Khách hàng",internal:"Brand nội bộ"} as const;
export const brandFormSchema = z.object({
  brandType:z.enum(["customer","internal"]).default("customer"),postingPlan:text(),
  brandName:text(240),legalName:text(240),shortName:text(160),industry:text(240),description:text(),
  fanpageUrl:multiUrl,pageId:text(100),website:multiUrl,socialLinks:text(),contactName:text(160),phone:text(100),email:text(240),
  address:text(1000),serviceArea:text(),openingHours:text(1000),products:text(10000),pricing:text(10000),differentiators:text(),promises:text(),
  audience:text(10000),positioning:text(),contentGoals:text(),businessGoals:text(),references:text(),comparisonRestrictions:text(),
  pronouns:text(400),tone:text(),writingStyle:text(10000),preferredWords:text(),forbiddenWords:text(),sensitiveInfo:text(),claimLimits:text(),cta:text(),hashtags:text(1000),
  primaryColor:color,secondaryColor:color,accentColor:color,fonts:text(1000),imageStyle:text(),logoRules:z.enum(["","always","ask","never"]).default(""),
  planName:text(240),contractMonths:z.string().regex(/^(|forever|[1-9]\d{0,2})$/).default(""),postsPerMonth:z.string().regex(/^(|[1-9]\d{0,2})$/).default(""),
  contractStart:date,contractEnd:date,minImages:z.string().regex(/^(|[0-9]|10)$/).default(""),defaultPostTime:z.string().regex(/^(|([01]\d|2[0-3]):[0-5]\d)$/).default(""),
  notesForAi:text(20000),internalNotes:z.string().max(500000).refine((value)=>countWords(value)<=10000,"Ghi chú tối đa 10.000 từ.").default(""),
  fanpageStyle:styleSchema.nullable().default(null),
  importedGuideline:text(250000),assets:z.array(z.object({id:z.string().min(1).max(160),role:z.enum(mediaRoles)}).strict()).max(60).default([]),
  confirmations:z.record(z.string().max(80),z.object({status:z.enum(["confirmed","unverified","not_applicable"]),source:z.string().max(1000)}).strict()).default({}),
}).strict().refine((data)=>!data.contractStart || !data.contractEnd || data.contractEnd>=data.contractStart,"Ngày kết thúc cần sau ngày bắt đầu.");
export type BrandForm = z.infer<typeof brandFormSchema>;
export function emptyBrandForm(): BrandForm { return brandFormSchema.parse({}); }
export const qaKeys = ["accuracy", "language", "visuals", "brand", "originality", "rights"] as const;
export const qaLabels: Record<typeof qaKeys[number], string> = {accuracy:"Dữ kiện đã xác minh",language:"Chính tả và diễn đạt",visuals:"Ảnh và kích thước",brand:"Logo và nhận diện",originality:"Từ cấm và độ trùng lặp",rights:"Bản quyền và an toàn nội dung"};
export const qaResultSchema = z.object({digest:z.string().regex(/^[a-f0-9]{64}$/),checks:z.array(z.object({key:z.enum(qaKeys),passed:z.boolean(),evidence:z.string().min(1).max(4000)}).strict()).length(6)}).strict();
export type QaResult = z.infer<typeof qaResultSchema>;
export const videoTargetsSchema=z.array(z.enum(["reels","page"])).min(1).max(2).refine(v=>new Set(v).size===v.length,"Nơi đăng bị lặp.").optional();
export const postSchema = z.object({videoTargets:videoTargetsSchema,key:z.string().uuid(),title:z.string().trim().min(1,"Vui lòng nhập tiêu đề bài.").max(240),caption:z.string().trim().min(1,"Vui lòng nhập caption bài.").max(20000),mediaIds:z.array(z.string().min(1).max(160)).max(10)}).strict();
export const batchSchema = z.discriminatedUnion("mode",[
  z.object({requestId:z.string().uuid(),customerId:z.string().min(1).max(160),mode:z.literal("manual"),prompt:z.string().max(20000).default(""),posts:z.array(postSchema).min(1).max(30),referenceIds:z.array(z.string().max(160)).max(10).default([])}).strict(),
  z.object({requestId:z.string().uuid(),customerId:z.string().min(1).max(160),mode:z.literal("ai"),prompt:z.string().trim().min(3).max(20000),count:z.number().int().min(1).max(30),referenceIds:z.array(z.string().max(160)).max(10).default([])}).strict(),
]);
export const brandSections: Array<{label:string;brandType?:BrandForm["brandType"];fields:Array<{key:keyof BrandForm;label:string;type?:"url"|"date"|"color"|"time";long?:boolean}>}> = [
  {label:"Nhận diện và liên hệ",fields:[{key:"brandType",label:"Loại hồ sơ"},{key:"brandName",label:"Tên thương hiệu"},{key:"legalName",label:"Tên pháp nhân"},{key:"shortName",label:"Tên gọi ngắn"},{key:"industry",label:"Ngành hàng"},{key:"description",label:"Mô tả hoạt động",long:true},{key:"fanpageUrl",label:"Link Fanpage",type:"url",long:true},{key:"pageId",label:"Page ID"},{key:"website",label:"Website",type:"url"},{key:"socialLinks",label:"Kênh mạng xã hội khác",long:true},{key:"contactName",label:"Người liên hệ"},{key:"phone",label:"Số điện thoại công khai"},{key:"email",label:"Email"},{key:"address",label:"Địa chỉ"},{key:"serviceArea",label:"Khu vực phục vụ"},{key:"openingHours",label:"Giờ mở cửa"}]},
  {label:"Sản phẩm, khách hàng và mục tiêu",fields:[{key:"products",label:"Sản phẩm/dịch vụ chủ lực",long:true},{key:"pricing",label:"Giá đã xác nhận",long:true},{key:"differentiators",label:"Điểm khác biệt",long:true},{key:"promises",label:"Cam kết có bằng chứng",long:true},{key:"audience",label:"Chân dung khách hàng, nhu cầu và dịp mua",long:true},{key:"positioning",label:"Định vị",long:true},{key:"contentGoals",label:"Mục tiêu nội dung",long:true},{key:"businessGoals",label:"Mục tiêu kinh doanh",long:true},{key:"references",label:"Nguồn và mẫu bài đã duyệt",long:true},{key:"comparisonRestrictions",label:"Giới hạn so sánh đối thủ",long:true}]},
  {label:"Giọng văn và điều cần tránh",fields:[{key:"pronouns",label:"Xưng hô thương hiệu - khách hàng"},{key:"tone",label:"Giọng điệu",long:true},{key:"writingStyle",label:"Phong cách, cấu trúc và độ dài",long:true},{key:"preferredWords",label:"Từ nên dùng",long:true},{key:"forbiddenWords",label:"Từ cấm riêng, cần xác nhận riêng với khách",long:true},{key:"sensitiveInfo",label:"Chủ đề và thông tin nhạy cảm cần tránh",long:true},{key:"claimLimits",label:"Giới hạn tuyên bố và chính sách",long:true},{key:"cta",label:"Lời kêu gọi hành động",long:true},{key:"hashtags",label:"Hashtag"}]},
  {label:"Nhận diện hình ảnh",fields:[{key:"primaryColor",label:"Màu Primary",type:"color"},{key:"secondaryColor",label:"Màu Secondary",type:"color"},{key:"accentColor",label:"Màu nhấn",type:"color"},{key:"fonts",label:"Font đã xác nhận"},{key:"imageStyle",label:"Phong cách ảnh, vị trí logo và vùng an toàn",long:true}]},
  {label:"Kế hoạch vận hành nội bộ",brandType:"internal",fields:[{key:"postingPlan",label:"Kế hoạch nội bộ",long:true}]},
  {label:"Gói dịch vụ tham khảo",brandType:"customer",fields:[{key:"planName",label:"Tên gói"},{key:"contractMonths",label:"Số tháng (forever nếu vĩnh viễn)"},{key:"postsPerMonth",label:"Số bài/tháng"},{key:"contractStart",label:"Ngày bắt đầu",type:"date"},{key:"contractEnd",label:"Ngày kết thúc",type:"date"}]},
  {label:"Định mức nội dung",fields:[{key:"minImages",label:"Số ảnh tối thiểu/bài"},{key:"defaultPostTime",label:"Giờ đăng mặc định",type:"time"}]},
];
export function brandSectionsFor(data:BrandForm){
  return brandSections.filter((section)=>!section.brandType || section.brandType===(data.brandType||"customer"));
}
export const basicBrandFields:ReadonlyArray<keyof BrandForm>=["brandType","brandName","contactName","phone","fanpageUrl","products","pronouns","forbiddenWords","primaryColor","secondaryColor","accentColor","minImages"];
export function basicBrandSections(data:BrandForm){
  void data;
  const groups=[
    {label:"Thông tin thương hiệu",keys:["brandType","brandName","contactName","phone","fanpageUrl"]},
    {label:"Nội dung bài viết",keys:["products","pronouns","forbiddenWords"]},
    {label:"Màu sắc và hình ảnh",keys:["primaryColor","secondaryColor","accentColor","minImages"]},
  ];
  const fields=new Map(brandSections.flatMap((section)=>section.fields).map((field)=>[field.key,field]));
  const labels:Partial<Record<keyof BrandForm,string>>={products:"Sản phẩm / dịch vụ chính",pronouns:"Cách xưng hô",tone:"Giọng viết mong muốn",forbiddenWords:"Từ / cụm từ cần tránh (nếu có)",contractMonths:"Số tháng hợp đồng (nếu có)",postsPerMonth:"Số bài mỗi tháng (nếu có)",minImages:"Số ảnh tối thiểu mỗi bài"};
  return groups.map((group)=>({label:group.label,fields:group.keys.map((key)=>{const field=fields.get(key as keyof BrandForm)!;return {...field,label:labels[field.key]||field.label};})}));
}
export function brandFormDiff(before:BrandForm,after:BrandForm):Array<{key:keyof BrandForm;label:string;before:string;after:string}>{
  before=brandFormSchema.parse(before);after=brandFormSchema.parse(after);
  const labels=new Map<string,string>(brandSections.flatMap((section)=>section.fields).map((field)=>[field.key,field.label]));
  for(const [key,label] of Object.entries({fanpageStyle:"Phong cách Fanpage",internalNotes:"Ghi chú nội bộ",notesForAi:"Chỉ dẫn cho AI",importedGuideline:"Guideline / đề xuất",assets:"Avatar, logo và tài liệu",logoRules:"Chính sách logo",confirmations:"Xác nhận và nguồn dữ liệu"}))labels.set(key,label);
  function stable(value:unknown):unknown{if(Array.isArray(value))return value.map(stable);if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>[key,stable(v)]));return value;}
  const show=(value:unknown)=>typeof value==="string"?value:JSON.stringify(stable(value),null,2);
  return (Object.keys(after) as Array<keyof BrandForm>).filter((key)=>JSON.stringify(stable(before[key]))!==JSON.stringify(stable(after[key])))
    .map((key)=>({key,label:labels.get(key)||key,before:show(before[key]),after:show(after[key])}));
}
