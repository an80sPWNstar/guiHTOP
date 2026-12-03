import QtQuick

Rectangle {
    id: graph
    required property var series
    required property var seriesColors
    property real fixedMaximum: 0
    property bool showGrid: series.length > 0
    implicitHeight: 52
    color: "#0b0f15"
    border.color: "#20242c"
    radius: 6

    Canvas {
        id: canvas
        anchors.fill: parent
        anchors.margins: 1
        antialiasing: true
        Connections {
            target: graph
            function onSeriesChanged() { canvas.requestPaint() }
            function onSeriesColorsChanged() { canvas.requestPaint() }
            function onFixedMaximumChanged() { canvas.requestPaint() }
            function onShowGridChanged() { canvas.requestPaint() }
        }
        onWidthChanged: requestPaint()
        onHeightChanged: requestPaint()
        onPaint: {
            const ctx = getContext("2d")
            ctx.reset()
            if (graph.showGrid) {
                ctx.strokeStyle = "#161a21"
                ctx.lineWidth = 1
                for (let line = 1; line <= 3; line++) {
                    const y = height * line / 4
                    ctx.beginPath()
                    ctx.moveTo(0, y)
                    ctx.lineTo(width, y)
                    ctx.stroke()
                }
            }
            if (!graph.series.length)
                return
            let maximum = graph.fixedMaximum
            if (!maximum) {
                let peak = 0
                for (const values of graph.series) {
                    for (const value of values)
                        if (value > peak)
                            peak = value
                }
                if (peak > 0) {
                    const magnitude = Math.pow(10, Math.floor(Math.log10(peak)))
                    const normalized = peak / magnitude
                    maximum = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude
                } else {
                    maximum = 1
                }
            }
            graph.series.forEach((values, index) => {
                const color = graph.seriesColors[index]
                const inset = 120 - values.length
                const point = (position) => height - Math.max(0, Math.min(maximum, values[position - inset] ?? 0)) * (height - 1) / maximum
                const gradient = ctx.createLinearGradient(0, 0, 0, height)
                gradient.addColorStop(0, Qt.rgba(color.r, color.g, color.b, 0.33))
                gradient.addColorStop(1, Qt.rgba(color.r, color.g, color.b, 0.03))
                ctx.beginPath()
                ctx.moveTo(0, height)
                for (let i = 0; i < 120; i++)
                    ctx.lineTo(i * width / 119, point(i))
                ctx.lineTo(width, height)
                ctx.closePath()
                ctx.fillStyle = gradient
                ctx.fill()

                ctx.beginPath()
                ctx.moveTo(0, point(0))
                for (let i = 1; i < 120; i++)
                    ctx.lineTo(i * width / 119, point(i))
                ctx.lineWidth = 1.5
                ctx.strokeStyle = color
                ctx.stroke()
            })
        }
    }
}
