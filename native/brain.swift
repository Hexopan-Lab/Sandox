// A small helper that lets Sandox use the language model built into macOS. It runs on this Mac only: the text it is given never leaves the computer.
// It reads one JSON request per line and writes one JSON reply per line.
//   {"id":1,"op":"status"}
//   {"id":2,"op":"ask","system":"…","prompt":"…"}
//   {"id":2,"op":"stop"}

import Foundation
import FoundationModels

actor Output {
  func send(_ reply: [String: String], id: Int) {
    var body: [String: Any] = reply
    body["id"] = id
    guard let data = try? JSONSerialization.data(withJSONObject: body) else { return }
    FileHandle.standardOutput.write(data + Data([10]))
  }
}

func status() -> [String: String] {
  let model = SystemLanguageModel.default
  switch model.availability {
  case .available:
    return ["type": "status", "available": "yes", "context": String(model.contextSize)]
  case .unavailable(let reason):
    let text = switch reason {
    case .deviceNotEligible: "This Mac does not support Apple Intelligence."
    case .appleIntelligenceNotEnabled: "Apple Intelligence is turned off. You can turn it on in System Settings."
    case .modelNotReady: "The on-device model is still being downloaded by macOS. Try again later."
    @unknown default: "The on-device model is not available right now."
    }
    return ["type": "status", "available": "no", "reason": text]
  }
}

func kind(of error: any Error) -> String {
  let text = String(describing: error).lowercased()
  if text.contains("contextsize") || text.contains("contextwindow") { return "context" }
  if text.contains("language") && text.contains("unsupported") { return "language" }
  if text.contains("guardrail") || text.contains("refusal") { return "refused" }
  return "failed"
}

@main struct Brain {
  static func main() async {
    let output = Output()
    var running: [Int: Task<Void, Never>] = [:]
    do {
      for try await line in FileHandle.standardInput.bytes.lines {
        guard let request = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any], let id = request["id"] as? Int else { continue }
        switch request["op"] as? String {
        case "status":
          await output.send(status(), id: id)
        case "stop":
          running.removeValue(forKey: id)?.cancel()
        case "ask":
          let system = request["system"] as? String ?? ""
          let prompt = request["prompt"] as? String ?? ""
          running[id] = Task {
            do {
              let session = LanguageModelSession(instructions: system)
              for try await part in session.streamResponse(to: prompt, options: GenerationOptions(temperature: 0.2)) {
                try Task.checkCancellation()
                await output.send(["type": "text", "text": part.content], id: id)
              }
              await output.send(["type": "done"], id: id)
            } catch {
              await output.send(["type": "error", "kind": kind(of: error), "message": error.localizedDescription], id: id)
            }
          }
        default: continue
        }
      }
    } catch {
      return
    }
  }
}
