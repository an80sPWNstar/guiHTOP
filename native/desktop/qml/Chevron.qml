import QtQuick

Canvas {
    id: chevron
    property color color: "#80ffffff"
    implicitWidth: 9
    implicitHeight: 5
    onColorChanged: requestPaint()
    onPaint: {
        const ctx = getContext("2d")
        ctx.reset()
        ctx.strokeStyle = chevron.color
        ctx.lineWidth = 1.5
        ctx.lineCap = "round"
        ctx.lineJoin = "round"
        ctx.beginPath()
        ctx.moveTo(0.75, 0.75)
        ctx.lineTo(width / 2, height - 0.75)
        ctx.lineTo(width - 0.75, 0.75)
        ctx.stroke()
    }
}
