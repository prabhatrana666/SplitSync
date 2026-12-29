import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import morgan from "morgan";
import dotenv from "dotenv";
import crypto from "crypto";
dotenv.config();

const app = express();
app.use(cors({ origin: process.env.CLIENT_ORIGIN?.split(",") || true }));
app.use(express.json({ limit: "1mb" }));
app.use(morgan("dev"));

const memberSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  upiId: { type: String, default: "" }
}, { _id: true });

const splitSchema = new mongoose.Schema({
  memberId: { type: mongoose.Schema.Types.ObjectId, required: true },
  amountPaise: { type: Number, required: true, min: 0 },
  weight: { type: Number, default: null }
}, { _id: false });

const expenseSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true },
  amountPaise: { type: Number, required: true, min: 1 },
  paidById: { type: mongoose.Schema.Types.ObjectId, required: true },
  category: { type: String, enum: ["Food","Travel","Stay","Utilities","Misc","Settlement"], default: "Misc" },
  splitType: { type: String, enum: ["equal","exact","shares","settlement"], default: "equal" },
  splits: { type: [splitSchema], default: [] },
  isSettlement: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
}, { _id: true });

const activitySchema = new mongoose.Schema({
  message: String,
  createdAt: { type: Date, default: Date.now }
}, { _id: true });

const groupSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  inviteCode: { type: String, unique: true, index: true },
  members: { type: [memberSchema], default: [] },
  expenses: { type: [expenseSchema], default: [] },
  activities: { type: [activitySchema], default: [] },
  createdAt: { type: Date, default: Date.now }
}, { timestamps: true });

const Group = mongoose.model("Group", groupSchema);
const validCategories = ["Food","Travel","Stay","Utilities","Misc","Settlement"];
const idOf = x => String(x?._id ?? x);
const paise = n => Number.isSafeInteger(n) && n >= 0;
const code = () => crypto.randomBytes(4).toString("hex").slice(0,6).toUpperCase();

function allocate(total, entries) {
  const sum = entries.reduce((s,x)=>s+x.weight,0);
  if (!(sum > 0)) throw new Error("Split weights must add up to more than zero.");
  let used = 0;
  return entries.map((x,i) => {
    const amount = i === entries.length-1 ? total-used : Math.floor(total*x.weight/sum);
    used += amount;
    return { memberId: x.memberId, amountPaise: amount, weight: x.weight };
  });
}
function computeBalances(group) {
  const map = new Map(group.members.map(m => [idOf(m), { memberId:idOf(m), name:m.name, paid:0, owed:0, net:0 }]));
  for (const e of group.expenses) {
    if (!map.has(idOf(e.paidById))) continue;
    map.get(idOf(e.paidById)).paid += e.amountPaise;
    for (const s of e.splits) if (map.has(idOf(s.memberId))) map.get(idOf(s.memberId)).owed += s.amountPaise;
  }
  return [...map.values()].map(x=>({...x,net:x.paid-x.owed}));
}
function simplify(balances) {
  const debtors = balances.filter(x=>x.net<0).map(x=>({id:x.memberId,name:x.name,amount:-x.net})).sort((a,b)=>b.amount-a.amount);
  const creditors = balances.filter(x=>x.net>0).map(x=>({id:x.memberId,name:x.name,amount:x.net})).sort((a,b)=>b.amount-a.amount);
  const transfers=[];
  let i=0,j=0;
  while(i<debtors.length && j<creditors.length) {
    const amount=Math.min(debtors[i].amount,creditors[j].amount);
    if(amount>0) transfers.push({fromId:debtors[i].id,from:debtors[i].name,toId:creditors[j].id,to:creditors[j].name,amountPaise:amount});
    debtors[i].amount-=amount; creditors[j].amount-=amount;
    if(debtors[i].amount===0)i++;
    if(creditors[j].amount===0)j++;
  }
  return transfers;
}
function present(group) {
  const balances=computeBalances(group);
  const categoryTotals={};
  for(const e of group.expenses) if(!e.isSettlement) categoryTotals[e.category]=(categoryTotals[e.category]||0)+e.amountPaise;
  return {
    group:{id:idOf(group),name:group.name,inviteCode:group.inviteCode,createdAt:group.createdAt},
    members:group.members.map(m=>({id:idOf(m),name:m.name,upiId:m.upiId||""})),
    expenses:group.expenses.map(e=>({id:idOf(e),title:e.title,amountPaise:e.amountPaise,paidById:idOf(e.paidById),category:e.category,splitType:e.splitType,splits:e.splits.map(s=>({memberId:idOf(s.memberId),amountPaise:s.amountPaise,weight:s.weight})),isSettlement:e.isSettlement,createdAt:e.createdAt})).sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt)),
    balances, settlements:simplify(balances),
    categoryTotals,
    activities:group.activities.map(a=>({id:idOf(a),message:a.message,createdAt:a.createdAt})).sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt))
  };
}
async function findGroup(req,res,next) {
  try {
    const group=await Group.findOne({inviteCode:req.params.code.toUpperCase()});
    if(!group) return res.status(404).json({message:"This invite code is invalid or the group no longer exists."});
    req.group=group; next();
  } catch(e){next(e);}
}
app.get("/api/health",(_,res)=>res.json({ok:true,service:"SplitSync API"}));

app.post("/api/groups",async(req,res,next)=>{
  try {
    const name=String(req.body.name||"").trim();
    const names=Array.isArray(req.body.members)?req.body.members:[];
    if(!name) return res.status(400).json({message:"Group name is required."});
    if(names.length<1) return res.status(400).json({message:"Add at least one member."});
    if(names.some(n=>!String(n).trim())) return res.status(400).json({message:"Member names cannot be empty."});
    let inviteCode; do {inviteCode=code();} while(await Group.exists({inviteCode}));
    const group=await Group.create({name,inviteCode,members:names.map(n=>({name:String(n).trim()})),activities:[{message:`${name} group created`} ]});
    const base=(process.env.PUBLIC_BASE_URL||"http://localhost:5173").replace(/\/$/,"");
    res.status(201).json({groupId:idOf(group),inviteCode,shareUrl:`${base}/group/${inviteCode}`,data:present(group)});
  }catch(e){next(e);}
});
app.get("/api/groups/:code",findGroup,(req,res)=>res.json(present(req.group)));
app.post("/api/groups/:code/members",findGroup,async(req,res,next)=>{
  try {
    const name=String(req.body.name||"").trim();
    if(!name) return res.status(400).json({message:"Member name is required."});
    req.group.members.push({name,upiId:String(req.body.upiId||"").trim()});
    req.group.activities.push({message:`${name} joined the group`});
    await req.group.save(); res.status(201).json(present(req.group));
  }catch(e){next(e);}
});
app.delete("/api/groups/:code/members/:memberId",findGroup,async(req,res,next)=>{
  try {
    const used=req.group.expenses.some(e=>idOf(e.paidById)===req.params.memberId || e.splits.some(s=>idOf(s.memberId)===req.params.memberId));
    if(used) return res.status(409).json({message:"This member is referenced by an expense or settlement and cannot be removed. Delete or correct those records first."});
    const member=req.group.members.id(req.params.memberId);
    if(!member) return res.status(404).json({message:"Member not found."});
    const name=member.name; member.deleteOne(); req.group.activities.push({message:`${name} was removed from the group`});
    await req.group.save(); res.json(present(req.group));
  }catch(e){next(e);}
});
app.post("/api/groups/:code/expenses",findGroup,async(req,res,next)=>{
  try {
    const {title,amountPaise,paidById,splitType="equal",splits=[],isSettlement=false}=req.body;
    const category=isSettlement?"Settlement":(req.body.category||"Misc");
    if(!String(title||"").trim()) return res.status(400).json({message:"Expense title is required."});
    if(!Number.isSafeInteger(amountPaise)||amountPaise<=0) return res.status(400).json({message:"Amount must be a positive integer number of paise."});
    if(!req.group.members.id(paidById)) return res.status(400).json({message:"Select a valid payer."});
    if(!validCategories.includes(category)) return res.status(400).json({message:"Invalid category."});
    if(!["equal","exact","shares","settlement"].includes(splitType)) return res.status(400).json({message:"Invalid split mode."});
    if(!Array.isArray(splits)||!splits.length) return res.status(400).json({message:"Select at least one participant."});
    const seen=new Set();
    for(const s of splits) {
      const mid=String(s.memberId);
      if(seen.has(mid)) return res.status(400).json({message:"A participant can only be included once."});
      seen.add(mid);
      if(!req.group.members.id(mid)) return res.status(400).json({message:"A split references an unknown member."});
    }
    let normalized;
    if(splitType==="exact"||splitType==="settlement") {
      if(splits.some(s=>!paise(s.amountPaise))) return res.status(400).json({message:"Every exact share must be a non-negative integer number of paise."});
      if(splits.reduce((a,s)=>a+s.amountPaise,0)!==amountPaise) return res.status(400).json({message:"Exact split amounts must sum exactly to the bill."});
      normalized=splits.map(s=>({memberId:s.memberId,amountPaise:s.amountPaise}));
    } else if(splitType==="equal") {
      const q=Math.floor(amountPaise/splits.length),r=amountPaise%splits.length;
      normalized=splits.map((s,i)=>({memberId:s.memberId,amountPaise:q+(i<r?1:0)}));
    } else {
      if(splits.some(s=>!Number.isFinite(Number(s.weight))||Number(s.weight)<=0)) return res.status(400).json({message:"Each share weight must be greater than zero."});
      normalized=allocate(amountPaise,splits.map(s=>({memberId:s.memberId,weight:Number(s.weight)})));
    }
    const payer=req.group.members.id(paidById);
    req.group.expenses.push({title:String(title).trim(),amountPaise,paidById,category,splitType,splits:normalized,isSettlement:Boolean(isSettlement)});
    req.group.activities.push({message:`${payer.name} ${isSettlement?"recorded a settlement":"added "+String(title).trim()+" ("+(amountPaise/100).toFixed(2)+")"}`});
    await req.group.save(); res.status(201).json(present(req.group));
  }catch(e){next(e);}
});
app.delete("/api/groups/:code/expenses/:id",findGroup,async(req,res,next)=>{
  try {
    const expense=req.group.expenses.id(req.params.id);
    if(!expense) return res.status(404).json({message:"Expense not found."});
    const title=expense.title; expense.deleteOne();
    req.group.activities.push({message:`Expense "${title}" was deleted`});
    await req.group.save(); res.json(present(req.group));
  }catch(e){next(e);}
});
app.use((err,req,res,next)=>{
  console.error(err);
  if(err.name==="ValidationError"||err.name==="CastError") return res.status(400).json({message:err.message});
  res.status(500).json({message:"Something went wrong. Please try again."});
});
const port=process.env.PORT||4000;
mongoose.connect(process.env.MONGODB_URI||"mongodb://127.0.0.1:27017/splitsync")
 .then(()=>app.listen(port,()=>console.log(`SplitSync API listening on ${port}`)))
 .catch(err=>{console.error("MongoDB connection failed:",err.message);process.exit(1);});
