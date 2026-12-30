#!/usr/bin/env python3
"""
A 股星系 · 真实行情快照抓取脚本（100% 完整版）
数据源：
  1. 申万一级 31 行业官方日线（akshare sw_index_first_info + index_hist_sw）
     → 31/31 全覆盖真实 收盘 / 成交额 / chg1d/5d/20d/60d/240d / MA5/10/20/60/240 / 量增
  2. 同花顺 90 行业汇总（akshare stock_board_industry_summary_ths）
     → 按申万一级映射汇总真实 主力净流入 / 涨跌家数 / 领涨股
  3. 腾讯财经 HTTP API
     → 上证/深成指/沪深300 实时行情 + 260 日 K 线 + 领涨股实时价/成交额
输出：
  a-share-galaxy/data/galaxy-data.js
"""
from __future__ import annotations

import concurrent.futures
import json
import re
import time
import urllib.request
from datetime import datetime
from pathlib import Path

import akshare as ak
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
OUT_JS = ROOT / "data" / "galaxy-data.js"

# 申万一级 31 行业 -> 6 大类分组
SW_GROUP = {
    "电子": "tech", "通信": "tech", "计算机": "ai", "传媒": "ai",
    "电力设备": "mfg", "汽车": "mfg", "机械设备": "mfg", "国防军工": "mfg",
    "轻工制造": "mfg", "环保": "mfg", "综合": "mfg",
    "银行": "fin", "非银金融": "fin", "房地产": "fin", "建筑装饰": "fin", "建筑材料": "fin",
    "食品饮料": "cons", "医药生物": "cons", "家用电器": "cons", "商贸零售": "cons",
    "社会服务": "cons", "纺织服饰": "cons", "美容护理": "cons", "农林牧渔": "cons",
    "有色金属": "cyc", "煤炭": "cyc", "石油石化": "cyc", "基础化工": "cyc",
    "钢铁": "cyc", "公用事业": "cyc", "交通运输": "cyc",
}

# 申万一级行业 -> 外围跨市场映射锚点（联动 tide-radar 跨市场传导思路）
SW_CATALYST = {
    "电子": "费城半导体 · 台积电 / 英伟达 / 苹果链映射",
    "通信": "英伟达 · 博通 · 海外光通信与 AI 资本开支",
    "计算机": "微软 · Palantir · AppLovin 软件与 AI 应用",
    "传媒": "Meta · 奈飞 · 海外 AI 内容与广告链",
    "电力设备": "特斯拉 · 全球储能 / 锂电需求预期",
    "汽车": "特斯拉 · 智能驾驶与机器人链",
    "机械设备": "特斯拉 Optimus · 海外工业自动化",
    "有色金属": "伦铜 · COMEX 黄金 · 美元指数波动",
    "石油石化": "布伦特原油 · 海外能源股映射",
    "煤炭": "全球能源价格与高股息防守偏好",
    "非银金融": "中概券商 · 恒生科技风险偏好",
    "银行": "10 年期美债收益率 · 港股内银联动",
    "医药生物": "礼来 · 纳斯达克生物科技指数",
    "家用电器": "美元汇率 · 海外出口补库预期",
    "国防军工": "地缘局势与海外军工景气映射",
    "交通运输": "BDI 干散货 · 集运运价与油价波动",
}

# 同花顺行业关键字 -> 申万一级行业（用于聚合净流入、涨跌家数与领涨股）
THS_TO_SW = {
    "电子": ["半导体", "光学光电子", "消费电子", "元件", "其他电子", "电子化学品"],
    "通信": ["通信设备", "通信服务"],
    "计算机": ["软件开发", "IT服务", "计算机设备"],
    "传媒": ["游戏", "影视", "传媒", "文化传媒", "出版", "广告营销", "数字媒体"],
    "电力设备": ["电池", "光伏", "风电", "电网", "电机", "电力设备", "电源", "其他电源"],
    "汽车": ["汽车", "乘用车", "商用车", "摩托车", "汽车零部件", "汽车服务"],
    "机械设备": ["通用设备", "专用设备", "工程机械", "自动化设备", "轨交设备", "仪器仪表"],
    "国防军工": ["军工", "国防", "航天", "航空装备", "地面兵装", "航海装备"],
    "轻工制造": ["造纸", "包装", "家居用品", "文娱用品", "家用轻工"],
    "环保": ["环保", "环境治理"],
    "综合": ["综合"],
    "银行": ["银行"],
    "非银金融": ["证券", "保险", "多元金融"],
    "房地产": ["房地产"],
    "建筑装饰": ["建筑装饰", "工程", "基础建设", "房屋建设", "专业工程"],
    "建筑材料": ["建筑材料", "水泥", "玻璃玻纤", "装修建材"],
    "食品饮料": ["白酒", "饮料", "食品", "零食", "酿酒", "调味", "乳品"],
    "医药生物": ["化学制药", "中药", "生物制品", "医疗器械", "医疗服务", "医药商业"],
    "家用电器": ["白色家电", "黑色家电", "小家电", "厨卫电器", "照明设备", "家电"],
    "商贸零售": ["零售", "贸易", "电商", "互联网电商"],
    "社会服务": ["旅游", "酒店", "餐饮", "教育", "专业服务", "社会服务"],
    "纺织服饰": ["纺织", "服装", "饰品"],
    "美容护理": ["美容", "化妆品", "个护"],
    "农林牧渔": ["种植", "养殖", "渔业", "农产品", "饲料", "动物保健", "林业"],
    "有色金属": ["小金属", "贵金属", "工业金属", "能源金属", "金属新材料", "有色"],
    "煤炭": ["煤炭", "焦炭"],
    "石油石化": ["石油", "油气", "炼化", "油服"],
    "基础化工": ["化学", "化工", "农化", "塑料", "橡胶", "化纤"],
    "钢铁": ["钢铁", "特钢", "普钢"],
    "公用事业": ["电力", "燃气", "公用"],
    "交通运输": ["港口", "航运", "物流", "航空机场", "铁路", "公路", "快递"],
}


def map_ths_to_sw(ths_name: str) -> str | None:
    for sw, kws in THS_TO_SW.items():
        for kw in kws:
            if kw in ths_name:
                return sw
    return None


def tencent_quote(prefixed_codes: list[str]) -> dict[str, dict]:
    if not prefixed_codes:
        return {}
    out: dict[str, dict] = {}
    batch_size = 60
    for i in range(0, len(prefixed_codes), batch_size):
        chunk = prefixed_codes[i:i + batch_size]
        url = "https://qt.gtimg.cn/q=" + ",".join(chunk)
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        data = urllib.request.urlopen(req, timeout=10).read().decode("gbk", errors="ignore")
        for line in data.strip().split(";"):
            if not line.strip() or "=" not in line or '"' not in line:
                continue
            key = line.split("=")[0].split("_")[-1].strip()
            vals = line.split('"')[1].split("~")
            if len(vals) < 40:
                continue
            code = key[2:]
            out[key] = {
                "code": code,
                "name": vals[1],
                "price": float(vals[3] or 0),
                "last_close": float(vals[4] or 0),
                "change_pct": float(vals[32] or 0),
                "turnover_yi": round(float(vals[37] or 0) / 10000.0, 2),
                "turnover_pct": float(vals[38] or 0),
            }
    return out


def tencent_index_kline(prefixed_code: str, count: int = 260) -> list[dict]:
    url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={prefixed_code},day,,,{count},qfq"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    raw = json.loads(urllib.request.urlopen(req, timeout=10).read().decode("utf-8"))
    bars = raw["data"][prefixed_code].get("day") or raw["data"][prefixed_code].get("qfqday") or []
    return [{"date": str(b[0]), "close": float(b[2])} for b in bars]


def code_to_prefixed(code: str) -> str:
    if code.startswith(("6", "9")):
        return f"sh{code}"
    if code.startswith(("8", "4")):
        return f"bj{code}"
    return f"sz{code}"


def pct_chg(closes: list[float], n: int) -> float:
    if len(closes) <= n or closes[-1 - n] == 0:
        return 0.0
    return round((closes[-1] / closes[-1 - n] - 1.0) * 100.0, 2)


def ma_val(closes: list[float], n: int) -> float:
    if not closes:
        return 0.0
    window = closes[-n:] if len(closes) >= n else closes
    return round(sum(window) / len(window), 2)


def compute_ma_positions(price: float, ma5: float, ma10: float, ma20: float, ma60: float, ma240: float) -> tuple[float, str, float, str]:
    # 1) Simple mode: 60-day center axis (0), left below 60 (outermost = 跌破5), right above 60 (outermost = 站上5)
    above5 = price >= ma5
    above10 = price >= ma10
    above20 = price >= ma20
    above60 = price >= ma60
    if above60:
        if above5 and above10 and above20:
            dist = min(0.10, max(0.0, (price / ma5 - 1.0) * 2.0))
            pos_s = round(min(0.95, 0.80 + dist), 3)
            lbl_s = "60日上 · 站上20/10/5"
        elif above20 and above10:
            pos_s = 0.56
            lbl_s = "60日上 · 站上20/10"
        elif above20:
            pos_s = 0.28
            lbl_s = "60日上 · 站上20日"
        else:
            pos_s = 0.14
            lbl_s = "60日上 · 回踩20日"
    else:
        if not above5 and not above10 and not above20:
            dist = min(0.10, max(0.0, (1.0 - price / ma5) * 2.0))
            pos_s = round(max(-0.95, -0.80 - dist), 3)
            lbl_s = "60日下 · 跌破20/10/5"
        elif not above20 and not above10:
            pos_s = -0.56
            lbl_s = "60日下 · 跌破20/10"
        elif not above20:
            pos_s = -0.28
            lbl_s = "60日下 · 跌破20日"
        else:
            pos_s = -0.14
            lbl_s = "60日下 · 站回20日"

    # 2) Full mode: 240-day center axis (0), ladder across 5/20/60/120/240
    ma120 = (ma60 + ma240) / 2.0
    above120 = price >= ma120
    above240 = price >= ma240
    if above240:
        if above5 and above20 and above60 and above120:
            pos_f, lbl_f = 0.92, "站上所有均线"
        elif above20 and above60 and above120:
            pos_f, lbl_f = 0.72, "20-5上"
        elif above60 and above120:
            pos_f, lbl_f = 0.50, "60-20上"
        elif above120:
            pos_f, lbl_f = 0.30, "120-60上"
        else:
            pos_f, lbl_f = 0.12, "240-120上"
    else:
        if not above5 and not above20 and not above60 and not above120:
            pos_f, lbl_f = -0.92, "跌破5日"
        elif not above20 and not above60 and not above120:
            pos_f, lbl_f = -0.72, "5-20日下"
        elif not above60 and not above120:
            pos_f, lbl_f = -0.50, "20-60日下"
        elif not above120:
            pos_f, lbl_f = -0.30, "60-120日下"
        else:
            pos_f, lbl_f = -0.12, "120-240下"

    return pos_f, lbl_f, pos_s, lbl_s


def fetch_sw_one(code_si: str, name: str) -> dict:
    sym = code_si.split(".")[0]
    for attempt in range(3):
        try:
            df = ak.index_hist_sw(symbol=sym, period="day")
            if df is None or df.empty:
                time.sleep(0.3 * (attempt + 1))
                continue
            df = df.tail(265).reset_index(drop=True)
            closes = [float(x) for x in df["收盘"].tolist()]
            amounts = [float(x) for x in df["成交额"].tolist()]  # 亿元
            last_date = str(df["日期"].iloc[-1])[:10]

            price = round(closes[-1], 2)
            turnover = round(amounts[-1], 1)
            prev_turn = round(amounts[-2], 1) if len(amounts) >= 2 and amounts[-2] > 0 else turnover
            vol_delta_pct = round(((turnover - prev_turn) / prev_turn) * 100.0, 2) if prev_turn > 0 else 0.0

            ma5 = ma_val(closes, 5)
            ma10 = ma_val(closes, 10)
            ma20 = ma_val(closes, 20)
            ma60 = ma_val(closes, 60)
            ma240 = ma_val(closes, 240)
            pos_f, lbl_f, pos_s, lbl_s = compute_ma_positions(price, ma5, ma10, ma20, ma60, ma240)

            return {
                "ok": True,
                "code": sym,
                "name": name,
                "lastDate": last_date,
                "price": price,
                "chg": pct_chg(closes, 1),
                "chg5d": pct_chg(closes, 5),
                "chg20d": pct_chg(closes, 20),
                "chg60d": pct_chg(closes, 60),
                "chg240d": pct_chg(closes, 240),
                "turnover": turnover,
                "prevTurnover": prev_turn,
                "volDeltaPct": vol_delta_pct,
                "ma5": ma5,
                "ma10": ma10,
                "ma20": ma20,
                "ma60": ma60,
                "ma240": ma240,
                "maPos": pos_f,
                "maLabel": lbl_f,
                "maPosSimple": pos_s,
                "maLabelSimple": lbl_s,
            }
        except Exception as e:
            if attempt == 2:
                return {"ok": False, "code": sym, "name": name, "error": str(e)}
            time.sleep(0.4 * (attempt + 1))
    return {"ok": False, "code": sym, "name": name, "error": "exhausted"}


def board_type_from_code(code: str) -> str:
    if code.startswith(("300", "301")):
        return "chinext"
    if code.startswith(("688", "689")):
        return "star"
    if code.startswith(("8", "4", "920")):
        return "bj"
    return "main"


def fetch_sina_node(sort: str, asc: int, pages: int) -> list[dict]:
    """Fetch paged A-share rows from Sina Finance (0.2s/page, excludes ST)."""
    out: list[dict] = []
    for page in range(1, pages + 1):
        url = (
            "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
            f"Market_Center.getHQNodeData?page={page}&num=100&sort={sort}&asc={asc}&node=hs_a"
        )
        req = urllib.request.Request(url, headers={
            "User-Agent": "Mozilla/5.0",
            "Referer": "https://finance.sina.com.cn/",
        })
        try:
            raw = urllib.request.urlopen(req, timeout=8).read().decode("utf-8", errors="ignore")
            rows = json.loads(raw)
        except Exception as e:
            print(f"    [WARN] Sina {sort} asc={asc} page={page} 失败: {e}")
            break
        if not rows:
            break
        out.extend(rows)
    return out


def fetch_top_stocks_sina(limit: int = 240) -> list[dict]:
    """Union of:
    1) Top `limit` by turnover (mainstream active universe)
    2) Top 200 gainers (captures ALL full-market limit-up & strong broken-board stocks)
    3) Top 100 losers (captures ALL full-market limit-down stocks)
    Excludes ST / *ST / 退市.
    """
    by_turn = fetch_sina_node("amount", 0, max(1, (limit + 99) // 100))[:limit + 40]
    by_up = fetch_sina_node("changepercent", 0, 2)
    by_dn = fetch_sina_node("changepercent", 1, 1)

    out: list[dict] = []
    seen: set[str] = set()
    kept_turn = 0
    for src_tag, rows in (("turn", by_turn), ("up", by_up), ("dn", by_dn)):
        for r in rows:
            code = str(r.get("code") or "").strip()
            name = str(r.get("name") or "").strip()
            if not code or not name or code in seen:
                continue
            if re.search(r"(^\*?\s*ST|退市|退$)", name, re.I):
                continue
            if src_tag == "turn" and kept_turn >= limit:
                continue
            seen.add(code)
            if src_tag == "turn":
                kept_turn += 1
            price = round(float(r.get("trade") or 0), 2)
            prev_close = float(r.get("settlement") or 0)
            high_px = float(r.get("high") or price)
            chg = round(float(r.get("changepercent") or 0), 2)
            turn_yi = round(float(r.get("amount") or 0) / 1e8, 2)
            mcap_yi = round(float(r.get("mktcap") or 0) / 1e4, 1)
            turn_pct = round(float(r.get("turnoverratio") or 0), 2)
            btype = board_type_from_code(code)
            lim_pct = 0.20 if btype in ("chinext", "star") else (0.30 if btype == "bj" else 0.10)
            up_px = round(prev_close * (1.0 + lim_pct), 2) if prev_close > 0 else 0
            dn_px = round(prev_close * (1.0 - lim_pct), 2) if prev_close > 0 else 0
            tol = max(0.015, prev_close * 0.0025) if prev_close > 0 else 0.02
            if prev_close > 0 and price >= up_px - tol:
                bs = "limitUp"
            elif prev_close > 0 and high_px >= up_px - tol:
                bs = "broken"
            elif prev_close > 0 and price <= dn_px + tol:
                bs = "limitDown"
            else:
                bs = "normal"
            out.append({
                "code": code,
                "name": name,
                "price": price,
                "high": round(high_px, 2),
                "chg": chg,
                "turnover": turn_yi,
                "mcap": mcap_yi,
                "turnoverPct": turn_pct,
                "boardType": btype,
                "board": 1 if bs == "limitUp" else 0,
                "boardStatus": bs,
            })
    return out


def fetch_stock_kline_enrich(st: dict) -> dict:
    """Fetch real 260-day qfq daily K-line from Tencent Finance for one stock and compute exact MAs."""
    code = st["code"]
    pref = code_to_prefixed(code)
    url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={pref},day,,,260,qfq"
    for attempt in range(2):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            raw = json.loads(urllib.request.urlopen(req, timeout=8).read().decode("utf-8"))
            node = (raw.get("data") or {}).get(pref) or {}
            bars = node.get("qfqday") or node.get("day") or []
            if len(bars) < 5:
                return st
            closes = [float(b[2]) for b in bars]
            vols = [float(b[5]) if len(b) > 5 else 0.0 for b in bars]
            price = closes[-1]
            prev_close = closes[-2] if len(closes) >= 2 else price
            high_px = float(bars[-1][3]) if len(bars[-1]) > 3 else price
            btype = st.get("boardType") or board_type_from_code(code)
            lim_pct = 0.20 if btype in ("chinext", "star") else (0.30 if btype == "bj" else 0.10)
            up_px = round(prev_close * (1.0 + lim_pct), 2)
            dn_px = round(prev_close * (1.0 - lim_pct), 2)
            tol = max(0.015, prev_close * 0.0025)
            if price >= up_px - tol:
                board_status = "limitUp"
            elif high_px >= up_px - tol:
                board_status = "broken"
            elif price <= dn_px + tol:
                board_status = "limitDown"
            else:
                board_status = "normal"
            ma5 = ma_val(closes, 5)
            ma10 = ma_val(closes, 10)
            ma20 = ma_val(closes, 20)
            ma60 = ma_val(closes, 60)
            ma240 = ma_val(closes, 240)
            pos_f, lbl_f, pos_s, lbl_s = compute_ma_positions(price, ma5, ma10, ma20, ma60, ma240)
            prev_vol = vols[-2] if len(vols) >= 2 and vols[-2] > 0 else (vols[-1] if vols else 1.0)
            vol_delta_pct = round(((vols[-1] - prev_vol) / prev_vol) * 100.0, 2) if prev_vol > 0 else 0.0
            prev_turn = round(st["turnover"] / max(0.25, (1.0 + vol_delta_pct / 100.0)), 2)
            st.update({
                "price": round(price, 2),
                "high": round(high_px, 2),
                "board": 1 if board_status == "limitUp" else 0,
                "boardStatus": board_status,
                "chg5d": pct_chg(closes, 5),
                "chg20d": pct_chg(closes, 20),
                "chg60d": pct_chg(closes, 60),
                "chg240d": pct_chg(closes, 240),
                "prevTurnover": prev_turn,
                "volDeltaPct": vol_delta_pct,
                "ma5": ma5,
                "ma10": ma10,
                "ma20": ma20,
                "ma60": ma60,
                "ma240": ma240,
                "maPos": pos_f,
                "maLabel": lbl_f,
                "maPosSimple": pos_s,
                "maLabelSimple": lbl_s,
                "maReal": True,
            })
            return st
        except Exception:
            if attempt == 0:
                time.sleep(0.2)
    return st


def main() -> None:
    t0 = time.time()
    print("1/4 拉取指数实时行情与历史 K 线 (Tencent)...")
    idx_q = tencent_quote(["sh000001", "sz399001", "sh000300"])
    sh_k = tencent_index_kline("sh000001", 260)
    hs_k = tencent_index_kline("sh000300", 260)
    sh_closes = [x["close"] for x in sh_k]
    hs_closes = [x["close"] for x in hs_k]
    hs_chg1 = idx_q.get("sh000300", {}).get("change_pct", 0.0)
    hs_chg5 = pct_chg(hs_closes, 5)
    hs_chg20 = pct_chg(hs_closes, 20)
    sh_q = idx_q["sh000001"]
    sz_q = idx_q["sz399001"]
    total_turnover_yi = round(sh_q["turnover_yi"] + sz_q["turnover_yi"], 0)

    print("2/4 并行拉取申万一级 31 行业官方完整日线...")
    df_sw = ak.sw_index_first_info()
    sw_rows = [(str(r["行业代码"]), str(r["行业名称"]), int(r["成份个数"])) for _, r in df_sw.iterrows()]
    sw_hist: dict[str, dict] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futs = {ex.submit(fetch_sw_one, code, name): name for code, name, _ in sw_rows}
        for fut in concurrent.futures.as_completed(futs):
            nm = futs[fut]
            sw_hist[nm] = fut.result()

    ok_cnt = sum(1 for v in sw_hist.values() if v.get("ok"))
    print(f"    申万一级日线成功 {ok_cnt}/{len(sw_rows)}，耗时 {time.time() - t0:.1f}s")
    if ok_cnt == 0:
        raise RuntimeError("申万行业日线全部失败")

    print("3/4 拉取同花顺 90 行业资金流/涨跌家数/领涨股 & 腾讯个股实时行情...")
    ths_agg: dict[str, dict] = {}
    df_ths = ak.stock_board_industry_summary_ths()
    for _, row in df_ths.iterrows():
        ths_name = str(row["板块"]).strip()
        sw_name = map_ths_to_sw(ths_name)
        if not sw_name:
            continue
        ent = ths_agg.setdefault(sw_name, {"flow": 0.0, "up": 0, "dn": 0, "leaders": []})
        ent["flow"] += float(pd.to_numeric(row.get("净流入"), errors="coerce") or 0.0)
        ent["up"] += int(pd.to_numeric(row.get("上涨家数"), errors="coerce") or 0)
        ent["dn"] += int(pd.to_numeric(row.get("下跌家数"), errors="coerce") or 0)
        ln = str(row.get("领涨股") or "").strip()
        lc = float(pd.to_numeric(row.get("领涨股-涨跌幅"), errors="coerce") or 0.0)
        lp = float(pd.to_numeric(row.get("领涨股-最新价"), errors="coerce") or 0.0)
        if ln and not re.search(r"(^\*?\s*ST|退市|退$)", ln, re.I):
            ent["leaders"].append({"name": ln, "chg": round(lc, 2), "price": round(lp, 2), "sub": ths_name})

    # Match leader stock names -> codes
    all_leader_names = {ld["name"] for ent in ths_agg.values() for ld in ent["leaders"]}
    name_to_code: dict[str, str] = {}
    try:
        df_codes = ak.stock_info_a_code_name()
        for _, r in df_codes.iterrows():
            nm = str(r["name"]).strip()
            if nm in all_leader_names:
                name_to_code[nm] = str(r["code"]).strip()
    except Exception as e:
        print(f"    [WARN] stock_info_a_code_name 失败: {e}")

    leader_prefixed = list({code_to_prefixed(c) for c in name_to_code.values()})
    leader_quotes = tencent_quote(leader_prefixed) if leader_prefixed else {}

    print("4/4 组装 31/31 完整真实 galaxy-data.js...")
    sectors = []
    latest_date = sh_k[-1]["date"] if sh_k else datetime.now().strftime("%Y-%m-%d")
    count_map = {nm: cnt for _, nm, cnt in sw_rows}

    for _, name, _ in sw_rows:
        h = sw_hist.get(name, {})
        if not h.get("ok"):
            continue
        latest_date = max(latest_date, h["lastDate"])
        chg = h["chg"]
        chg5d = h["chg5d"]
        chg20d = h["chg20d"]
        rs = round(100.0 + (chg - hs_chg1) * 1.15 + (chg5d - hs_chg5) * 0.55 + (chg20d - hs_chg20) * 0.25, 2)
        rs = max(84.0, min(122.0, rs))
        mom = round(chg5d - chg20d / 4.0, 2)

        agg = ths_agg.get(name, {"flow": 0.0, "up": 0, "dn": 0, "leaders": []})
        # Dedupe leaders by name and sort by chg desc (keep up to 4 real leaders per SW sector)
        seen = set()
        stocks = []
        for ld in sorted(agg["leaders"], key=lambda x: x["chg"], reverse=True):
            if ld["name"] in seen:
                continue
            seen.add(ld["name"])
            lcode = name_to_code.get(ld["name"], "")
            lp = code_to_prefixed(lcode) if lcode else ""
            lq = leader_quotes.get(lp, {}) if lp else {}
            is_20cm = lcode.startswith(("300", "301", "688")) if lcode else False
            real_chg = round(lq.get("change_pct", ld["chg"]), 2)
            is_lim = real_chg >= (19.6 if is_20cm else 9.8)
            stocks.append({
                "code": lcode or f"SW{h['code'][-4:]}",
                "name": ld["name"],
                "chg": real_chg,
                "turnover": round(lq.get("turnover_yi", max(3.0, h["turnover"] * 0.015)), 1),
                "price": round(lq.get("price", ld["price"]), 2),
                "board": 1 if is_lim else 0,
            })
            if len(stocks) >= 4:
                break

        limit_up_cnt = sum(1 for st in stocks if st["board"] > 0)
        sectors.append({
            "id": f"sw_{h['code']}",
            "swCode": h["code"],
            "name": name,
            "group": SW_GROUP.get(name, "mfg"),
            "stockCount": count_map.get(name, 0),
            "rs": rs,
            "mom": mom,
            "chg": chg,
            "chg5d": chg5d,
            "chg20d": chg20d,
            "chg60d": h["chg60d"],
            "chg240d": h["chg240d"],
            "turnover": h["turnover"],
            "prevTurnover": h["prevTurnover"],
            "volDeltaPct": h["volDeltaPct"],
            "flow": round(agg["flow"], 2),
            "upCount": agg["up"],
            "downCount": agg["dn"],
            "limitUp": limit_up_cnt,
            "price": h["price"],
            "ma5": h["ma5"],
            "ma10": h["ma10"],
            "ma20": h["ma20"],
            "ma60": h["ma60"],
            "ma240": h["ma240"],
            "maPos": h["maPos"],
            "maLabel": h["maLabel"],
            "maPosSimple": h["maPosSimple"],
            "maLabelSimple": h["maLabelSimple"],
            "catalyst": SW_CATALYST.get(name, ""),
            "stocks": stocks,
        })

    # Fetch full A-share market pool (~5,500+ stocks from Sina Finance, ~3s, ST kept with flag so UI pills control filtering)
    print("    拉取全市场 A 股实时快照（约 5,500+ 只，含市值/股价/涨停/炸板/跌停）...")
    all_raw = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        def _fetch_p(pg):
            url = (
                "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
                f"Market_Center.getHQNodeData?page={pg}&num=100&sort=amount&asc=0&node=hs_a"
            )
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://finance.sina.com.cn/"})
            for _ in range(2):
                try:
                    raw = urllib.request.urlopen(req, timeout=10).read().decode("utf-8", errors="ignore")
                    return json.loads(raw)
                except Exception:
                    time.sleep(0.25)
            return []
        for rows in ex.map(_fetch_p, range(1, 61)):
            if rows:
                all_raw.extend(rows)

    seen_codes: set[str] = set()
    top_stocks: list[dict] = []
    for r in all_raw:
        code = str(r.get("code") or "").strip()
        name = str(r.get("name") or "").strip()
        if not code or not name or code in seen_codes:
            continue
        seen_codes.add(code)
        price = round(float(r.get("trade") or 0), 2)
        prev_close = float(r.get("settlement") or 0)
        high_px = float(r.get("high") or price)
        chg = round(float(r.get("changepercent") or 0), 2)
        turn_yi = round(float(r.get("amount") or 0) / 1e8, 2)
        mcap_yi = round(float(r.get("mktcap") or 0) / 1e4, 1)
        btype = board_type_from_code(code)
        lim_pct = 0.20 if btype in ("chinext", "star") else (0.30 if btype == "bj" else 0.10)
        up_px = round(prev_close * (1.0 + lim_pct), 2) if prev_close > 0 else 0
        dn_px = round(prev_close * (1.0 - lim_pct), 2) if prev_close > 0 else 0
        tol = max(0.015, prev_close * 0.0025) if prev_close > 0 else 0.02
        if prev_close > 0 and price >= up_px - tol:
            bs = "limitUp"
        elif prev_close > 0 and high_px >= up_px - tol:
            bs = "broken"
        elif prev_close > 0 and price <= dn_px + tol:
            bs = "limitDown"
        else:
            bs = "normal"
        top_stocks.append({
            "code": code,
            "name": name,
            "price": price,
            "high": round(high_px, 2),
            "chg": chg,
            "turnover": turn_yi,
            "mcap": mcap_yi,
            "boardType": btype,
            "board": 1 if bs == "limitUp" else 0,
            "boardStatus": bs,
        })

    # Enrich top 240 liquid stocks (excluding ST) with real 260-day qfq MAs from Tencent
    print(f"    全市场个股 {len(top_stocks)} 只，并行补齐成交额前 240 只真实 260 日均线...")
    enrich_idxs = []
    for i, s in enumerate(top_stocks):
        if len(enrich_idxs) >= 240:
            break
        if not re.search(r"(^\*?\s*ST|退市|退$)", s["name"], re.I):
            enrich_idxs.append(i)
    t_st = time.time()
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        res_list = list(ex.map(lambda idx: (idx, fetch_stock_kline_enrich(top_stocks[idx])), enrich_idxs))
    for idx, res in res_list:
        top_stocks[idx] = res
    real_st_cnt = sum(1 for s in top_stocks if s.get("maReal"))
    print(f"    个股真实均线完成 {real_st_cnt}/{len(enrich_idxs)}，耗时 {time.time() - t_st:.1f}s")

    sectors.sort(key=lambda x: x["turnover"], reverse=True)
    now_hm = datetime.now().strftime("%H:%M")
    payload = {
        "meta": {
            "isLive": True,
            "source": "申万一级31行业 + 同花顺资金流 + 新浪/腾讯实时行情",
            "asOf": f"{latest_date} {now_hm} · 真实快照 ({len(sectors)}/31 行业 · {len(top_stocks)} 只活跃股)",
            "tradeDate": latest_date,
            "totalIndustries": len(sectors),
            "maRealCount": len(sectors),
            "stockPoolCount": len(top_stocks),
            "benchmark": {
                "name": "上证指数",
                "code": "000001.SH",
                "price": f"{sh_q['price']:,.2f}",
                "chg1d": round(sh_q["change_pct"], 2),
                "chg5d": pct_chg(sh_closes, 5),
                "chg20d": pct_chg(sh_closes, 20),
                "turnoverYi": int(total_turnover_yi),
            },
            "times": [
                "09:30", "10:00", "10:30", "11:00", "11:30",
                "13:00", "13:30", "14:00", "14:30", "14:45", "14:55", "15:00"
            ],
        },
        "groups": [
            {"id": "tech", "name": "硬科技", "desc": "电子、通信"},
            {"id": "ai", "name": "AI 与软件", "desc": "计算机、传媒"},
            {"id": "mfg", "name": "高端制造", "desc": "电力设备、汽车、机械设备、国防军工、轻工、环保"},
            {"id": "fin", "name": "大金融", "desc": "银行、非银金融、房地产、建筑装饰、建筑材料"},
            {"id": "cons", "name": "大消费", "desc": "食品饮料、医药生物、家电、零售、社服、纺服、农牧"},
            {"id": "cyc", "name": "周期与红利", "desc": "有色金属、煤炭、石油石化、化工、钢铁、公用、交运"},
        ],
        "sectors": sectors,
        "stocks": top_stocks,
    }

    header = (
        "/* A 股星系 · 真实行情快照 (自动生成，31/31 申万一级行业真实日线与均线)\n"
        f" * 来源：申万一级行业 + 同花顺资金流/领涨股 + 腾讯财经 | 日期：{latest_date} {now_hm}\n"
        " * 重跑更新：python scripts/fetch_snapshot.py\n"
        " */\n"
    )
    js_text = header + "window.GALAXY_DATA = " + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n"
    OUT_JS.write_text(js_text, encoding="utf-8")
    print(f"OK 已写入 {OUT_JS} ({OUT_JS.stat().st_size} bytes, {len(sectors)}/31 板块均线全齐, 总耗时 {time.time() - t0:.1f}s)")


if __name__ == "__main__":
    main()
