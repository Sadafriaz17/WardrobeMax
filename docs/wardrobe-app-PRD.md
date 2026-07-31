# Product requirement document — digital wardrobe & outfit assistant

## 1. Overview
A mobile-friendly web app that lets a user build a digital wardrobe from photos, get outfit recommendations from a chatbot for a given occasion, and visualize the recommended outfit on their own body via virtual try-on.

## 2. Problem statement
Users struggle to plan outfits from clothes they already own, and want a way to preview how a suggested outfit will actually look on them before deciding.

## 3. Goals (in scope for this project)
- Upload a clothing item photo → auto-tagged and added to a digital wardrobe
- Ask a chatbot for an outfit recommendation for a specific occasion
- Upload a photo of the user → visualize the recommended outfit on their body

## 4. Non-goals (explicitly out of scope, given timeline)
- User accounts / multi-user auth — single test user for the demo
- E-commerce, purchase links, or shopping recommendations
- Manual tag editing UI
- Outfit history, saved favorites, or social sharing
- Production-grade scaling, monitoring, or security hardening

## 5. Users
Single persona: someone who wants outfit help from clothes they already own, for a specific occasion (e.g. wedding, interview, casual outing).

## 6. Core user flows
1. **Add to wardrobe:** user uploads a clothing photo → item is auto-tagged (type, color, formality, season) → appears in wardrobe grid
2. **Get a recommendation:** user asks the chatbot for an outfit for an occasion → chatbot queries the wardrobe and returns a combination of items
3. **Visualize:** user taps "visualize on me," uploads/reuses a photo of themselves → sees the recommended outfit composited onto their photo

## 7. Functional requirements
| Feature | Requirement |
|---|---|
| Upload | Accept JPEG/PNG, client-side compress before upload |
| Auto-tagging | Return type, color, formality, season tags via vision LLM call |
| Wardrobe view | Grid view, filterable by tag |
| Chatbot | Tool-calling against wardrobe API, occasion-aware recommendation |
| Try-on | Compose person photo + garment photos into a single rendered image |

## 8. Technical approach (pretrained models only, no training)
- Tagging & chat: Gemini API free tier (vision + tool-calling) or local Ollama vision model as fallback
- Try-on: CatVTON, self-hosted on Google Colab free GPU tier, exposed via ngrok tunnel
- Backend: FastAPI
- Storage: Firebase (Firestore + Storage) or SQLite + local disk
- Frontend: React, mobile-first responsive

## 9. Success criteria for the demo
- A user can upload at least 3-5 wardrobe items and see them tagged correctly
- The chatbot returns a sensible outfit for at least 2 different occasion prompts
- The try-on visualization renders for at least one pre-tested user photo + outfit combination
- The full flow works end-to-end live, or a recorded backup exists if live API/GPU calls are unreliable

## 10. Risks
- Try-on latency/reliability on free-tier Colab GPU — mitigate with pre-generated fallback results
- Free-tier API rate limits if multiple team members test simultaneously — mitigate by centralizing calls through one backend-owned key

## 11. Timeline
See the 4-day sprint plan document for the day-by-day breakdown.
