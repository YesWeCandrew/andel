/** Reads a picked file as JSON. Uses FileReader because Safari only has File.text() from version 14. */
export function readJsonFile(file: File): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error("That file couldn't be read."))
    reader.onload = () => {
      try {
        resolve(JSON.parse(String(reader.result)))
      } catch {
        reject(new Error("That file isn't valid JSON."))
      }
    }
    reader.readAsText(file)
  })
}
