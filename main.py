import os
import json
import random
import asyncio
import requests
import re
from bs4 import BeautifulSoup
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from typing import List, Optional
from dotenv import load_dotenv
from urllib.parse import urljoin, quote

load_dotenv()

app = FastAPI()

# User Agents for human-like behavior
USER_AGENTS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/115.0"
]

class StoreConfig(BaseModel):
    id: str
    name: str
    url: str
    selector: str
    nameSelector: str
    priceSelector: str
    imageSelector: str
    enabled: bool

class ScrapeRequest(BaseModel):
    query: str
    stores: List[StoreConfig]
    proxy: Optional[str] = None
    scraperApiKey: Optional[str] = None

def scrape_store(store: StoreConfig, query: str, proxy: Optional[str], scraper_api_key: Optional[str]):
    target_url = store.url.replace("{query}", quote(query))
    
    try:
        api_key = scraper_api_key or os.getenv("SCRAPER_API_KEY") or "71bbb4e424901d7dc5a2ff94e991bd80"
        
        if api_key:
            # ScraperAPI integration with UAE Premium Proxy
            print(f"[Python ScraperAPI] Fetching {store.name} via UAE Premium Proxy...")
            scraper_url = f"http://api.scraperapi.com?api_key={api_key}&url={quote(target_url)}&render=true&country_code=ae&premium=true"
            response = requests.get(scraper_url, timeout=60)
        else:
            # Direct request with proxy
            headers = {
                "User-Agent": random.choice(USER_AGENTS),
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
                "Accept-Language": "en-US,en;q=0.9,ar;q=0.8",
            }
            proxies = None
            if proxy:
                proxies = {"http": proxy, "https": proxy}
            
            response = requests.get(target_url, headers=headers, proxies=proxies, timeout=30)

        if response.status_code != 200:
            return {"storeName": store.name, "products": [], "error": f"HTTP {response.status_code}"}

        soup = BeautifulSoup(response.text, 'html.parser')
        products = []

        # Replicate the selector logic from server.ts
        selectors = [
            (store.selector, store.nameSelector, store.priceSelector, store.imageSelector),
            (".product-item", ".product-item-name", ".price", "img"),
            (".product", ".title", ".price", "img"),
            (".item", ".name", ".price", "img"),
            ("div[class*='product']", "h2,h3", "span[class*='price']", "img")
        ]

        for s, ns, ps, isel in selectors:
            if not s: continue
            items = soup.select(s)
            if items:
                for item in items[:12]:
                    name_el = item.select_one(ns) if ns else None
                    price_el = item.select_one(ps) if ps else None
                    img_el = item.select_one(isel) if isel else item.select_one("img")
                    
                    name = name_el.get_text(strip=True) if name_el else ""
                    price_text = price_el.get_text(strip=True) if price_el else ""
                    
                    # Price parsing
                    price_match = re.search(r'[\d,.]+', price_text)
                    price = 0.0
                    if price_match:
                        price = float(price_match.group(0).replace(',', ''))
                    
                    if name and price > 0:
                        image = ""
                        if img_el:
                            image = img_el.get('src') or img_el.get('data-src') or img_el.get('data-lazy-src')
                            if image and not image.startswith('http'):
                                image = urljoin(target_url, image)
                        
                        # Product link
                        link_el = item.select_one("a")
                        product_url = target_url
                        if link_el and link_el.get('href'):
                            product_url = urljoin(target_url, link_el.get('href'))

                        products.append({
                            "name": name,
                            "price": price,
                            "currency": "AED",
                            "image": image or f"https://picsum.photos/seed/{quote(name)}/200/200",
                            "storeName": store.name,
                            "url": product_url
                        })
                if products:
                    break

        return {
            "storeName": store.name,
            "products": products,
            "error": None if products else "No products found. Please check selectors."
        }
    except Exception as e:
        print(f"Error scraping {store.name}: {str(e)}")
        return {"storeName": store.name, "products": [], "error": str(e)}

@app.post("/api/scrape")
async def scrape(req: ScrapeRequest):
    tasks = [asyncio.to_thread(scrape_store, store, req.query, req.proxy, req.scraperApiKey) for store in req.stores]
    results = await asyncio.gather(*tasks)
    return results

# Serve static files from React build
if os.path.exists("dist"):
    app.mount("/", StaticFiles(directory="dist", html=True), name="static")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=3000)
