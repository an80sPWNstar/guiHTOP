import QtQuick
import QtQuick.Layouts
import QtQuick.Effects

// One GPU in the C4 Corvette skin. Port of guiTOP gpu-card-corvette.js and the
// body.skin-corvette .corvette-card rules: every clamp() is fit() on card width and viewport height.
Rectangle {
    id: card
    required property var gpu
    required property real viewportHeight

    function fit(min, cqw, vh, max) {
        return Math.max(min, Math.min(max, card.width * cqw / 100, card.viewportHeight * vh / 100))
    }
    function px(min, cqw, vh, max) {
        return Math.round(fit(min, cqw, vh, max))
    }

    readonly property real padX: fit(10, 3.5, 2.0, 18)
    readonly property real padY: fit(8, 3, 1.71, 16)
    readonly property real headerGap: fit(4, 3, 1.71, 14)
    readonly property real bodyGap: fit(4, 2.2, 1.26, 10)
    readonly property real wedgeMin: fit(70, 42, 23.98, 210)
    readonly property real modPadV: fit(3, 1.7, 0.97, 8)
    readonly property real modPadH: fit(4, 2.4, 1.37, 12)
    readonly property real modGap: fit(2, 1.5, 0.86, 8)
    readonly property real tempW: fit(10, 3.5, 2.0, 18)
    readonly property real tempH: fit(16, 9, 5.14, 46)
    readonly property real vramW: fit(20, 9, 5.14, 44)
    readonly property real vramH: fit(30, 17, 9.71, 88)
    readonly property real rightW: fit(56, 25, 14.27, 152)
    readonly property real pwrMinW: fit(28, 11, 6.3, 52)
    readonly property real pwrPadV: fit(3, 1.7, 0.97, 8)
    readonly property real pwrPadH: fit(2, 1.2, 0.7, 6)
    readonly property real pwrSegW: fit(8, 4, 2.3, 18)
    readonly property real coolantW: fit(14, 5, 2.86, 26)
    readonly property real loadSide: fit(4, 1.6, 0.91, 10)

    readonly property bool hasUtil: gpu.util != null
    readonly property real utilPct: hasUtil ? Math.max(0, Math.min(100, gpu.util)) : 0
    readonly property real litBars: hasUtil ? utilPct / 100 * 24 : 0
    readonly property bool hasTemp: gpu.temp != null
    readonly property real tempPct: hasTemp ? Math.max(0, Math.min(100, gpu.temp)) : 0
    readonly property real vramPct: (gpu.memUsed != null && gpu.memTotal) ? Math.round(gpu.memUsed / gpu.memTotal * 100) : 0
    property string badge: String(gpu.index ?? 0)
    property string fuelLabel: "VRAM"
    property string meterLabel: "PWR"
    property string meterUnit: "W"
    property var meterValue: gpu.powerDraw
    property real meterPct: gpu.powerDraw == null ? 0 : Math.round(gpu.powerDraw / (gpu.powerLimit || 350) * 100)

    function wedgeColor(t) {
        return t > 0.85 ? "#ff2e3e" : t > 0.70 ? "#ff8a1e" : t > 0.45 ? "#ffcc00" : "#2ecc40"
    }
    function wedgeUnlit(t) {
        return t > 0.85 ? "#804a1414" : "#12ffffff"
    }
    function tempColor(f) {
        return f > 0.85 ? "#ff3b30" : f > 0.70 ? "#ff8a1e" : f > 0.45 ? "#ffcc00" : "#2ecc40"
    }
    function vramColor(f) {
        return f > 0.88 ? "#ff2e3e" : "#2ecc40"
    }
    function pwrColor(f) {
        return f > 0.90 ? "#ff2e3e" : f > 0.82 ? "#ff5a1e" : f > 0.72 ? "#ff9a2e" : "#c8a018"
    }

    implicitHeight: content.implicitHeight + 2 * content.y
    color: "#0a0805"
    border.width: 1
    border.color: "#38ffb000"
    radius: 12

    FontLoader { id: rajdhani; source: "qrc:/guihtop/Rajdhani-Bold.ttf" }
    FontLoader { id: orbitron; source: "qrc:/guihtop/Orbitron.ttf" }
    FontLoader { id: dseg14; source: "qrc:/guihtop/DSEG14Classic-Regular.ttf" }
    FontLoader { id: dseg7; source: "qrc:/guihtop/DSEG7Classic-Bold.ttf" }
    FontLoader { id: mono; source: "qrc:/guihtop/share-tech-mono.ttf" }

    // Text with a blurred copy behind it: the glow. The sharp Text is drawn on top.
    component GlowText: Item {
        property alias text: label.text
        property alias font: label.font
        property alias color: label.color
        implicitWidth: label.implicitWidth
        implicitHeight: label.implicitHeight

        MultiEffect {
            source: label
            anchors.fill: label
            blurEnabled: true
            blurMax: 16
            blur: 0.8
            autoPaddingEnabled: true
            opacity: 0.8
        }
        Text { id: label }
    }

    // A column of lit/unlit segments, bottom to top. The glow sits behind the segments.
    component SegColumn: Rectangle {
        id: seg
        required property int count
        required property real litCount
        required property var colorFor
        property real gap: 2
        property real pad: 2
        color: "#80000000"

        MultiEffect {
            source: segInner
            anchors.fill: segInner
            blurEnabled: true
            blurMax: 16
            blur: 0.8
            autoPaddingEnabled: true
            opacity: 0.8
        }
        Item {
            id: segInner
            anchors.fill: parent
            anchors.margins: seg.pad
            Repeater {
                model: seg.count
                Rectangle {
                    required property int index
                    readonly property real segH: Math.max(1, (segInner.height - (seg.count - 1) * seg.gap) / seg.count)
                    y: segInner.height - (index + 1) * segH - index * seg.gap
                    width: segInner.width
                    height: segH
                    radius: 1
                    color: (index + 1) <= seg.litCount ? seg.colorFor((index + 1) / seg.count) : "#12ffffff"
                    Behavior on color { ColorAnimation { duration: 300 } }
                }
            }
        }
    }

    // Failed-state stripe from CorvetteCard.qml, always visible here.
    Canvas {
        width: 13
        height: card.height
        onHeightChanged: requestPaint()
        Component.onCompleted: requestPaint()
        onPaint: {
            const ctx = getContext("2d")
            ctx.clearRect(0, 0, width, height)
            ctx.fillStyle = "#ffb000"
            ctx.beginPath()
            ctx.moveTo(12, 1)
            ctx.quadraticCurveTo(1, 1, 1, 12)
            ctx.lineTo(1, height - 12)
            ctx.quadraticCurveTo(1, height - 1, 12, height - 1)
            ctx.quadraticCurveTo(4, height - 3, 4, height - 12)
            ctx.lineTo(4, 12)
            ctx.quadraticCurveTo(4, 3, 12, 1)
            ctx.fill()
        }
    }

    ColumnLayout {
        id: content
        x: card.padX + 1
        y: card.padY + 1
        width: card.width - 2 * (card.padX + 1)
        spacing: 0

        RowLayout {
            Layout.fillWidth: true
            Layout.bottomMargin: card.headerGap
            spacing: 10

            Rectangle {
                Layout.preferredWidth: 26
                Layout.preferredHeight: 26
                radius: 7
                color: "#14ffb000"
                border.width: 1
                border.color: "#40ffb000"
                Text {
                    anchors.centerIn: parent
                    text: card.badge
                    color: "#ffb000"
                    font.family: orbitron.name
                    font.pixelSize: 11
                    font.bold: true
                }
            }
            Text {
                Layout.fillWidth: true
                text: card.gpu.name || "Unknown GPU"
                elide: Text.ElideRight
                horizontalAlignment: Text.AlignRight
                color: "#f2fff0dc"
                font.family: rajdhani.name
                font.bold: true
                font.pixelSize: card.px(11, 3.4, 1.94, 16)
            }
        }

        RowLayout {
            Layout.fillWidth: true
            spacing: card.bodyGap

            RowLayout {
                Layout.fillWidth: true
                Layout.fillHeight: true
                spacing: 8

                Item {
                    id: scaleCol
                    Layout.fillHeight: true
                    Layout.preferredWidth: scaleProbe.implicitWidth

                    Text {
                        id: scaleProbe
                        visible: false
                        text: "100"
                        font.family: dseg14.name
                        font.pixelSize: card.px(6, 2, 1.14, 10)
                    }
                    Repeater {
                        model: ["100", "80", "60", "40", "20", "0"]
                        Text {
                            required property int index
                            required property string modelData
                            y: index * (scaleCol.height - height) / 5
                            text: modelData
                            color: "#8cffae1a"
                            font.family: dseg14.name
                            font.pixelSize: card.px(6, 2, 1.14, 10)
                        }
                    }
                }

                Rectangle {
                    id: wedge
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    Layout.minimumHeight: card.wedgeMin
                    implicitHeight: card.wedgeMin
                    radius: 5
                    color: "#66000000"

                    MultiEffect {
                        source: bars
                        anchors.fill: bars
                        blurEnabled: true
                        blurMax: 16
                        blur: 0.8
                        autoPaddingEnabled: true
                        opacity: 0.8
                    }
                    Item {
                        id: bars
                        anchors.fill: parent
                        anchors.leftMargin: 8
                        anchors.rightMargin: 8
                        anchors.topMargin: 6
                        anchors.bottomMargin: 6
                        Repeater {
                            model: 24
                            Rectangle {
                                required property int index
                                readonly property real t: index / 23
                                readonly property real barHeight: Math.max(0, (bars.height - 23 * 3) / 24)
                                y: bars.height - (index + 1) * barHeight - index * 3
                                width: bars.width * (14 + 86 * Math.pow(t, 1.6)) / 100
                                height: barHeight
                                radius: 2
                                color: (index + 1) <= card.litBars ? card.wedgeColor(t) : card.wedgeUnlit(t)
                                Behavior on color { ColorAnimation { duration: 300 } }
                            }
                        }
                    }

                    Rectangle {
                        id: loadBox
                        anchors.right: parent.right
                        anchors.bottom: parent.bottom
                        anchors.rightMargin: 6
                        anchors.bottomMargin: 6
                        width: loadCol.implicitWidth + 2 * (2 + card.loadSide)
                        height: loadCol.implicitHeight + 4 + 3 + 2
                        color: "#0d0a04"
                        border.width: 2
                        border.color: "#7a4a10"
                        radius: 6

                        ColumnLayout {
                            id: loadCol
                            x: 2 + card.loadSide
                            y: 4
                            spacing: 0

                            Text {
                                Layout.alignment: Qt.AlignHCenter
                                text: "LOAD"
                                color: "#ff8a1e"
                                font.family: dseg14.name
                                font.pixelSize: card.px(6, 2, 1.14, 10)
                                font.letterSpacing: 2
                            }
                            Rectangle {
                                Layout.fillWidth: true
                                Layout.preferredHeight: 1
                                Layout.bottomMargin: 3
                                gradient: Gradient {
                                    orientation: Gradient.Horizontal
                                    GradientStop { position: 0.0; color: "transparent" }
                                    GradientStop { position: 0.5; color: "#80ff8a1e" }
                                    GradientStop { position: 1.0; color: "transparent" }
                                }
                            }
                            RowLayout {
                                Layout.alignment: Qt.AlignHCenter
                                spacing: 3
                                GlowText {
                                    Layout.alignment: Qt.AlignTop
                                    text: card.hasUtil ? String(Math.round(card.utilPct)) : "—"
                                    color: "#ffae1a"
                                    font.family: dseg7.name
                                    font.pixelSize: card.px(12, 5, 2.85, 26)
                                }
                                Text {
                                    Layout.alignment: Qt.AlignTop
                                    text: "%"
                                    color: "#ffae1a"
                                    font.family: mono.name
                                    font.pixelSize: card.px(11, 4.4, 2.51, 22)
                                }
                            }
                        }
                    }
                }
            }

            ColumnLayout {
                Layout.preferredWidth: card.rightW
                Layout.minimumWidth: card.rightW
                Layout.maximumWidth: card.rightW
                Layout.fillHeight: true
                spacing: 0

                Rectangle {
                    id: tempModule
                    Layout.fillWidth: true
                    implicitHeight: tempContent.implicitHeight + 2 * (2 + card.modPadV)
                    color: "#0d0a04"
                    border.width: 2
                    border.color: "#6a4a10"
                    radius: 8
                    clip: true

                    ColumnLayout {
                        id: tempContent
                        anchors.fill: parent
                        anchors.topMargin: 2 + card.modPadV
                        anchors.bottomMargin: 2 + card.modPadV
                        anchors.leftMargin: 2 + card.modPadH
                        anchors.rightMargin: 2 + card.modPadH
                        spacing: 0

                        RowLayout {
                            Layout.fillWidth: true
                            spacing: card.modGap

                            SegColumn {
                                Layout.alignment: Qt.AlignVCenter
                                Layout.preferredWidth: card.tempW
                                Layout.preferredHeight: card.tempH
                                radius: 2
                                pad: 2
                                gap: 2
                                count: 8
                                litCount: card.tempPct / 100 * 8
                                colorFor: card.tempColor
                            }
                            Item {
                                Layout.fillWidth: true
                                Layout.alignment: Qt.AlignVCenter
                                Layout.preferredHeight: tempReadRow.implicitHeight
                                RowLayout {
                                    id: tempReadRow
                                    anchors.centerIn: parent
                                    spacing: 2
                                    GlowText {
                                        Layout.alignment: Qt.AlignTop
                                        text: card.hasTemp ? String(Math.round(card.gpu.temp)) : "—"
                                        color: "#ffae1a"
                                        font.family: dseg7.name
                                        font.pixelSize: card.px(12, 5, 2.85, 26)
                                    }
                                    Text {
                                        Layout.alignment: Qt.AlignTop
                                        text: "°C"
                                        color: "#ffae1a"
                                        font.family: mono.name
                                        font.pixelSize: card.px(7, 2.6, 1.48, 13)
                                    }
                                }
                            }
                        }

                        RowLayout {
                            Layout.alignment: Qt.AlignHCenter
                            Layout.topMargin: 6
                            spacing: 6
                            Text {
                                Layout.alignment: Qt.AlignVCenter
                                text: "TEMP"
                                color: "#ff8a1e"
                                font.family: dseg14.name
                                font.pixelSize: card.px(7, 2.3, 1.31, 11)
                                font.letterSpacing: 2
                            }
                            Canvas {
                                id: coolant
                                Layout.alignment: Qt.AlignVCenter
                                Layout.preferredWidth: card.coolantW
                                Layout.preferredHeight: card.coolantW * 0.75
                                onWidthChanged: requestPaint()
                                onHeightChanged: requestPaint()
                                onPaint: {
                                    const ctx = getContext("2d")
                                    ctx.clearRect(0, 0, width, height)
                                    ctx.save()
                                    ctx.scale(width / 24, height / 18)
                                    ctx.strokeStyle = "#ff8a1e"
                                    ctx.lineWidth = 1.8
                                    ctx.beginPath()
                                    ctx.moveTo(2, 6)
                                    ctx.quadraticCurveTo(5, 2, 8, 6)
                                    ctx.quadraticCurveTo(11, 10, 14, 6)
                                    ctx.quadraticCurveTo(17, 2, 20, 6)
                                    ctx.moveTo(2, 12)
                                    ctx.quadraticCurveTo(5, 8, 8, 12)
                                    ctx.quadraticCurveTo(11, 16, 14, 12)
                                    ctx.quadraticCurveTo(17, 8, 20, 12)
                                    ctx.stroke()
                                    ctx.restore()
                                }
                            }
                        }
                    }
                }

                Item {
                    Layout.fillHeight: true
                    Layout.minimumHeight: 10
                }

                Rectangle {
                    id: vramModule
                    Layout.fillWidth: true
                    implicitHeight: vramContent.implicitHeight + 2 * (2 + card.modPadV)
                    color: "#0d0a04"
                    border.width: 2
                    border.color: "#6a4a10"
                    radius: 8
                    clip: true

                    ColumnLayout {
                        id: vramContent
                        anchors.fill: parent
                        anchors.topMargin: 2 + card.modPadV
                        anchors.bottomMargin: 2 + card.modPadV
                        anchors.leftMargin: 2 + card.modPadH
                        anchors.rightMargin: 2 + card.modPadH
                        spacing: 0

                        RowLayout {
                            Layout.alignment: Qt.AlignHCenter
                            spacing: card.modGap

                            SegColumn {
                                Layout.alignment: Qt.AlignVCenter
                                Layout.preferredWidth: card.vramW
                                Layout.preferredHeight: card.vramH
                                radius: 3
                                pad: 3
                                gap: 2
                                count: 14
                                litCount: card.vramPct / 100 * 14
                                colorFor: card.vramColor
                            }
                            Item {
                                id: vramMarkers
                                Layout.alignment: Qt.AlignVCenter
                                Layout.preferredHeight: card.vramH
                                implicitWidth: Math.max(fMarker.implicitWidth, halfMarker.implicitWidth, eMarker.implicitWidth)

                                Text {
                                    id: fMarker
                                    y: 0
                                    text: "F  " + (card.gpu.memTotal ? String(Math.round(card.gpu.memTotal / 1073741824)) : "—") + "G"
                                    color: "#ffae1a"
                                    font.family: dseg14.name
                                    font.pixelSize: card.px(8, 2.6, 1.48, 13)
                                }
                                Text {
                                    id: halfMarker
                                    y: (vramMarkers.height - height) / 2
                                    text: "1/2"
                                    color: "#ffae1a"
                                    font.family: dseg14.name
                                    font.pixelSize: card.px(6, 1.9, 1.08, 9)
                                }
                                Text {
                                    id: eMarker
                                    y: vramMarkers.height - height
                                    text: "E"
                                    color: "#ffae1a"
                                    font.family: dseg14.name
                                    font.pixelSize: card.px(8, 2.6, 1.48, 13)
                                }
                            }
                        }

                        Text {
                            Layout.alignment: Qt.AlignHCenter
                            Layout.topMargin: card.px(2, 1.5, 0.86, 7)
                            text: card.fuelLabel
                            color: "#ffb000"
                            font.family: dseg14.name
                            font.pixelSize: card.px(7, 2.3, 1.31, 11)
                            font.letterSpacing: 1
                        }
                    }
                }
            }

            Rectangle {
                id: pwrModule
                Layout.fillHeight: true
                implicitWidth: Math.max(card.pwrMinW, pwrContent.implicitWidth + 2 * (2 + card.pwrPadH))
                color: "#0d0a04"
                border.width: 2
                border.color: "#6a4a10"
                radius: 8
                clip: true

                ColumnLayout {
                    id: pwrContent
                    anchors.fill: parent
                    anchors.topMargin: 2 + card.pwrPadV
                    anchors.bottomMargin: 2 + card.pwrPadV
                    anchors.leftMargin: 2 + card.pwrPadH
                    anchors.rightMargin: 2 + card.pwrPadH
                    spacing: 4

                    SegColumn {
                        Layout.alignment: Qt.AlignHCenter
                        Layout.fillHeight: true
                        Layout.minimumHeight: 40
                        Layout.preferredWidth: card.pwrSegW
                        radius: 2
                        pad: 2
                        gap: 2
                        count: 20
                        litCount: Math.max(0, Math.min(100, card.meterPct)) / 100 * 20
                        colorFor: card.pwrColor
                    }
                    RowLayout {
                        Layout.alignment: Qt.AlignHCenter
                        spacing: 1
                        GlowText {
                            Layout.alignment: Qt.AlignBaseline
                            text: card.meterValue != null ? String(Math.round(card.meterValue)) : "—"
                            color: "#c8a018"
                            font.family: dseg7.name
                            font.pixelSize: card.px(9, 3.2, 1.8, 14)
                        }
                        Text {
                            Layout.alignment: Qt.AlignBaseline
                            text: card.meterUnit
                            color: "#ffae1a"
                            font.family: dseg14.name
                            font.pixelSize: card.px(6, 2, 1.1, 9)
                        }
                    }
                    Text {
                        Layout.alignment: Qt.AlignHCenter
                        text: card.meterLabel
                        color: "#99ffb000"
                        font.family: dseg14.name
                        font.pixelSize: card.px(7, 2.3, 1.31, 11)
                        font.letterSpacing: 0.5
                    }
                }
            }
        }
    }
}
